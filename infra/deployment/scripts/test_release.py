"""Exercise archive validation and release ordering without AWS credentials."""

from argparse import Namespace
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import artifact
import publish


class MemoryStore:
    def __init__(self):
        self.files = {}
        self.writes = []

    def read(self, key, *, optional=False):
        if optional:
            return self.files.get(key)
        return self.files[key]

    def put(self, key, data, content_type, cache, previous=None):
        if self.files.get(key) != previous:
            raise AssertionError("object precondition did not match")
        self.writes.append(key)
        self.files[key] = (data, artifact.digest(data))
        return self.files[key]

    def remember(self, key, data, content_type, cache=publish.CACHE_ENTRY):
        if key in self.files:
            assert self.files[key][0] == data
            return self.files[key]
        return self.put(key, data, content_type, cache)

    def invalidate(self, reference):
        self.writes.append("invalidate")


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.store = MemoryStore()
        self.fallback = patch.object(artifact, "APP", self.root / "no-app")
        self.fallback.start()
        self.addCleanup(self.fallback.stop)

    def build(self, label):
        commit = label * 40
        directory = self.root / label
        artifact.build_archive(directory, commit)
        return commit, directory / "showcase.tar.gz", (directory / "sha256.txt").read_text().strip()

    def deploy(self, sequence, build, *, mode="publish", fail=False, fail_metadata=False):
        commit, archive_path, sha256 = build
        if mode == "rollback":
            archive_path = self.root / "rollback.tar.gz"
        report = self.root / "release-evidence.json"
        env = {
            "GITHUB_RUN_ID": str(sequence * 10),
            "GITHUB_RUN_ATTEMPT": "1",
            "GITHUB_RUN_NUMBER": str(sequence),
            "GITHUB_SHA": commit,
            "GITHUB_REF": "refs/heads/main",
            "GITHUB_REPOSITORY": "mikegtech/RUNOPS",
        }

        def version_response(_url):
            if fail_metadata:
                return 404, {}, b""
            return 200, {"Cache-Control": "no-store"}, self.store.files[publish.VERSION_KEY][0]

        with (
            patch.dict(publish.os.environ, env),
            patch.object(publish, "Store", return_value=self.store),
            patch.object(publish, "ensure_current"),
            patch.object(publish, "verify_http", side_effect=ValueError("qualification failed") if fail else None),
            patch.object(publish, "response", side_effect=version_response),
        ):
            publish.publish(Namespace(mode=mode, archive=archive_path, digest=sha256, report=report,
                                      url="https://runops.mikegtech.com"))
        return json.loads(report.read_bytes())

    def test_release_rollback_and_forward_recovery(self):
        first, second, third = (self.build(label) for label in "abc")
        self.assertEqual(self.deploy(1, first)["commit"], first[0])
        self.assertLess(self.store.writes.index("live/assets/not-found-v1.txt"),
                        self.store.writes.index("live/demo/incident/index.html"))
        self.assertEqual(self.deploy(2, second)["artifactDigest"], second[2])
        self.assertEqual(self.deploy(3, first, mode="rollback")["artifactDigest"], first[2])
        self.assertEqual((self.root / "rollback.tar.gz").read_bytes(), first[1].read_bytes())
        with self.assertRaisesRegex(ValueError, "superseded"):
            self.deploy(2, second)
        self.assertEqual(self.deploy(4, third)["artifactDigest"], third[2])

    def test_failed_http_verification_preserves_prior_public_version(self):
        first, second = (self.build(label) for label in "ab")
        self.deploy(1, first)
        previous = self.store.read("live/version.json")
        with self.assertRaisesRegex(ValueError, "qualification failed"):
            self.deploy(2, second, fail=True)
        self.assertEqual(previous, self.store.read("live/version.json"))
        self.assertNotIn(f"verified/{second[2]}.json", self.store.files)

    def test_failed_first_release_removes_unverified_routes_and_recovers(self):
        first, second, third = (self.build(label) for label in "abc")
        with self.assertRaisesRegex(ValueError, "qualification failed"):
            self.deploy(1, first, fail=True)
        for document in artifact.DOCUMENTS:
            self.assertEqual(self.store.read(f"live/{document}")[0], publish.UNAVAILABLE_DOCUMENT)
        self.assertNotIn(publish.VERSION_KEY, self.store.files)
        self.assertNotIn(f"verified/{first[2]}.json", self.store.files)

        with self.assertRaisesRegex(ValueError, "public release metadata"):
            self.deploy(2, second, fail_metadata=True)
        for document in artifact.DOCUMENTS:
            self.assertEqual(self.store.read(f"live/{document}")[0], publish.UNAVAILABLE_DOCUMENT)
        self.assertEqual(self.store.read(publish.VERSION_KEY)[0], publish.UNAVAILABLE_VERSION)
        self.assertNotIn(f"verified/{second[2]}.json", self.store.files)
        self.assertEqual(self.deploy(3, third)["artifactDigest"], third[2])

    def test_lost_root_put_acknowledgement_restores_candidate_by_etag(self):
        build = self.build("a")
        put = self.store.put
        root = "live/index.html"

        def put_with_lost_reply(key, data, content_type, cache, previous=None):
            result = put(key, data, content_type, cache, previous)
            if key == root and previous is None:
                raise TimeoutError("root PUT response lost")
            return result

        with patch.object(self.store, "put", side_effect=put_with_lost_reply):
            with self.assertRaisesRegex(TimeoutError, "root PUT response lost"):
                self.deploy(1, build)
        for document in artifact.DOCUMENTS:
            self.assertEqual(self.store.read(f"live/{document}")[0], publish.UNAVAILABLE_DOCUMENT)
        self.assertNotIn(publish.VERSION_KEY, self.store.files)
        self.assertNotIn(f"verified/{build[2]}.json", self.store.files)

    def test_unreadable_root_after_lost_put_is_recorded_as_uncertain(self):
        build = self.build("a")
        put = self.store.put
        read = self.store.read
        root = "live/index.html"

        def put_with_lost_reply(key, data, content_type, cache, previous=None):
            result = put(key, data, content_type, cache, previous)
            if key == root and previous is None:
                raise TimeoutError("root PUT response lost")
            return result

        def read_with_failure(key, *, optional=False):
            if key == root and not optional:
                raise TimeoutError("root GET response lost")
            return read(key, optional=optional)

        with (
            patch.object(self.store, "put", side_effect=put_with_lost_reply),
            patch.object(self.store, "read", side_effect=read_with_failure),
        ):
            with self.assertRaisesRegex(RuntimeError, "could not confirm or restore.*live/index.html"):
                self.deploy(1, build)
        receipt = json.loads((self.root / "release-evidence.json").read_bytes())
        self.assertEqual(receipt["publicVerification"], "uncertain")
        self.assertEqual(self.store.writes.count(root), 1)
        self.assertEqual(read("live/demo/incident/index.html")[0], publish.UNAVAILABLE_DOCUMENT)
        self.assertNotIn(f"verified/{build[2]}.json", self.store.files)

    def test_account_shaped_package_version_is_rejected_before_archive_creation(self):
        app = self.root / "app"
        app.mkdir()
        (app / "package.json").write_text(json.dumps({
            "version": "1.0.0+" + "123456" * 2,
            "scripts": {"build:showcase": "vite build"},
        }))
        output = self.root / "artifact"
        with (
            patch.object(artifact, "APP", app),
            patch.object(artifact, "build_app", side_effect=lambda site, _scripts: artifact.build_shell(site)),
        ):
            with self.assertRaisesRegex(ValueError, "AWS account identifier found in build.json"):
                artifact.build_archive(output, "a" * 40)
        self.assertFalse((output / "showcase.tar.gz").exists())

    def test_public_version_rejects_sensitive_strings_and_accepts_github_run_id(self):
        public_run_id = int("123456" * 2)
        version = {"runId": public_run_id, "runNumber": 2, "runAttempt": 1, "version": "1.0.0"}
        self.assertEqual(json.loads(publish.encode_public_version(version)), version)
        version["version"] = f"1.0.0+{public_run_id}"
        with self.assertRaisesRegex(ValueError, "AWS account identifier found in public release metadata"):
            publish.encode_public_version(version)

    def test_archive_rejects_tampering_and_claimed_live_evidence(self):
        _commit, path, sha256 = self.build("a")
        _build, files = artifact.open_archive(path, sha256)
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            artifact.open_archive(path, "0" * 64)
        files["evidence.json"] = json.dumps([{
            "id": "demo", "title": "Demo", "classification": "live", "source": "private",
        }]).encode()
        with self.assertRaisesRegex(ValueError, "sanitized receipt"):
            artifact.validate_files(files)
        files["site/assets/private-summary-8d7b6b37.json"] = b"test-account-" + b"123456" * 2
        with self.assertRaisesRegex(ValueError, "AWS account identifier"):
            artifact.validate_files(files)


class HttpQualificationTests(unittest.TestCase):
    def verify(self, post_status, *, incident_status=200):
        base = "https://runops.mikegtech.com"
        store = Namespace(bucket="showcase-qualification-fixture")
        files = {
            f"site/{publish.DOCUMENTS[0]}": b"overview",
            f"site/{publish.DOCUMENTS[1]}": b"investigation",
        }
        response_headers = {
            "Content-Type": "text/html",
            "Strict-Transport-Security": "max-age=31536000",
            "Content-Security-Policy": "default-src 'none'",
            "Cache-Control": "no-store",
        }
        self.requests = []

        def public_response(url, method="GET"):
            self.requests.append((url.removeprefix(base), method))
            if url.startswith("http://"):
                return 301, {"Location": f"{base}/"}, b""
            if url == f"{base}{publish.INCIDENT_ROUTE}" and method == "POST":
                return post_status, {}, b""
            if url == f"{base}/":
                return 200, response_headers, b"overview"
            if url == f"{base}{publish.INCIDENT_ROUTE}":
                return incident_status, response_headers, b"investigation"
            if url == f"{base}{publish.INCIDENT_ROUTE}/":
                return 200, response_headers, b"investigation"
            if url.startswith(f"https://{store.bucket}.s3."):
                return 403, {}, b""
            return 404, {}, b""

        with patch.object(publish, "response", side_effect=public_response):
            publish.verify_http(base, files, store)

    def test_cloudfront_mapped_post_denial_requires_get_on_the_same_route(self):
        self.verify(404)
        incident = publish.INCIDENT_ROUTE
        self.assertLess(self.requests.index((incident, "GET")), self.requests.index((incident, "POST")))

        with self.assertRaisesRegex(ValueError, "public document verification failed"):
            self.verify(404, incident_status=404)
        self.assertNotIn((incident, "POST"), self.requests)

    def test_post_successes_and_redirects_fail_public_qualification(self):
        for status in (200, 204, 301, 307):
            with self.subTest(status=status), self.assertRaisesRegex(ValueError, "did not deny POST"):
                self.verify(status)
