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

    def deploy(self, sequence, build, *, mode="publish", fail=False):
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
            return 200, {"Cache-Control": "no-store"}, self.store.files["live/version.json"][0]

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
