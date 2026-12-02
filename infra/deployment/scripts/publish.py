"""Publish or restore a validated showcase archive using the deployment role."""

import argparse
from datetime import datetime, timezone
import json
import mimetypes
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from artifact import DOCUMENTS, ROOT, check_sensitive, open_archive

RELEASE_PATHS = (
    "apps", "packages", "infra/deployment", "docs/deployment", ".github/workflows/deploy-showcase.yml",
    "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc", ".node-version",
    ".nvmrc", ":(glob)tsconfig*.json", ":(glob)vite.config.*",
)
INCIDENT_ROUTE = "/demo/incident"
ENTRYPOINTS = ("/", "/index.html", INCIDENT_ROUTE, f"{INCIDENT_ROUTE}/", f"{INCIDENT_ROUTE}/index.html")
INVALIDATION_PATHS = (*ENTRYPOINTS, "/version.json")
CACHE_ASSET = "public, max-age=31536000, immutable"
CACHE_ENTRY = "no-store, max-age=0"
VERSION_KEY = "live/version.json"
HTML_CONTENT_TYPE = "text/html; charset=utf-8"
JSON_CONTENT_TYPE = "application/json"
UNAVAILABLE_DOCUMENT = b"""<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RUNOPS showcase unavailable</title>
<main><h1>RUNOPS showcase unavailable</h1><p>Check back after the next release.</p></main>
</html>
"""
CONTENT_TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".woff": "font/woff", ".woff2": "font/woff2"}


def encode(data):
    return (json.dumps(data, sort_keys=True, indent=2) + "\n").encode()


UNAVAILABLE_VERSION = encode({
    "environment": "showcase",
    "deploymentResult": "unavailable",
    "publicVerification": "failed",
})


def encode_public_version(version):
    # These integers come from GitHub Actions and are public even when they reach 12 digits.
    github_fields = {"runId", "runNumber", "runAttempt"}
    if any(type(version[key]) is not int or version[key] <= 0 for key in github_fields):
        raise ValueError("invalid public GitHub run metadata")
    check_sensitive(encode({key: value for key, value in version.items() if key not in github_fields}),
                    "public release metadata")
    return encode(version)


class AwsError(Exception):
    def __init__(self, operation, stderr):
        match = re.search(r"An error occurred \(([^)]+)\)", stderr)
        self.code = match[1] if match else "CLIError"
        super().__init__(f"{operation} failed ({self.code})")


class Store:
    def __init__(self):
        self.bucket = os.environ["SHOWCASE_BUCKET"]
        self.distribution = os.environ["SHOWCASE_DISTRIBUTION"]

    @staticmethod
    def aws(service, operation, *args):
        result = subprocess.run(
            ["aws", "--no-cli-pager", service, operation, *args, "--output", "json"],
            text=True, capture_output=True,
        )
        if result.returncode:
            raise AwsError(operation, result.stderr)
        return json.loads(result.stdout) if result.stdout.strip() else {}

    def read(self, key, *, optional=False):
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / "object"
            try:
                result = self.aws("s3api", "get-object", "--bucket", self.bucket, "--key", key, str(file))
            except AwsError as error:
                # Without ListBucket, S3 intentionally reports a missing key as AccessDenied.
                if optional and error.code in {"NoSuchKey", "404", "AccessDenied", "403"}:
                    return None
                raise
            return (file.read_bytes(), result["ETag"])

    def put(self, key, data, content_type, cache, previous=None):
        condition = ("--if-none-match", "*") if previous is None else ("--if-match", previous[1])
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / "object"
            file.write_bytes(data)
            result = self.aws(
                "s3api", "put-object", "--bucket", self.bucket, "--key", key, "--body", str(file),
                "--content-type", content_type, "--cache-control", cache, *condition,
            )
            return (data, result["ETag"])

    def remember(self, key, data, content_type, cache=CACHE_ENTRY):
        try:
            return self.put(key, data, content_type, cache)
        except AwsError as error:
            if error.code not in {"PreconditionFailed", "412"}:
                raise
            existing = self.read(key)
            if existing[0] != data:
                raise ValueError("immutable showcase object has different bytes")
            return existing

    def invalidate(self, reference):
        batch = {"Paths": {"Quantity": len(INVALIDATION_PATHS), "Items": INVALIDATION_PATHS},
                 "CallerReference": reference}
        invalidation = self.aws(
            "cloudfront", "create-invalidation", "--distribution-id", self.distribution,
            "--invalidation-batch", json.dumps(batch),
        )["Invalidation"]["Id"]
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            status = self.aws(
                "cloudfront", "get-invalidation", "--distribution-id", self.distribution, "--id", invalidation,
            )["Invalidation"]["Status"]
            if status == "Completed":
                return
            time.sleep(5)
        raise TimeoutError("CloudFront invalidation did not complete")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, file, code, message, headers, new_url):
        return None


def response(url, method="GET"):
    opener = build_opener(NoRedirect)
    try:
        result = opener.open(Request(url, method=method), timeout=10)
    except HTTPError as error:
        result = error
    with result:
        return (result.status, result.headers, result.read(10 * 1024 * 1024 + 1))


def verify_http(base, files, store):
    endpoint = urlsplit(base)
    code, headers, _ = response(f"http://{endpoint.hostname}/")
    if code not in {301, 302, 307, 308} or headers.get("Location") != f"{base}/":
        raise ValueError("HTTP does not redirect to the expected HTTPS site")

    for route, document in (("/", DOCUMENTS[0]), (INCIDENT_ROUTE, DOCUMENTS[1]), (f"{INCIDENT_ROUTE}/", DOCUMENTS[1])):
        code, headers, body = response(base + route)
        if (
            code != 200 or body != files[f"site/{document}"] or "text/html" not in headers.get("Content-Type", "")
            or not headers.get("Strict-Transport-Security") or not headers.get("Content-Security-Policy")
            or "no-store" not in headers.get("Cache-Control", "")
        ):
            raise ValueError(f"public document verification failed at {route}")

    for name, content in files.items():
        if name.startswith("site/assets/"):
            code, headers, body = response(f"{base}/{name[5:]}")
            if code != 200 or body != content or "immutable" not in headers.get("Cache-Control", ""):
                raise ValueError(f"public asset verification failed at {name[5:]}")
            expected_type = mime_type(name)
            if expected_type not in headers.get("Content-Type", ""):
                raise ValueError(f"incorrect asset MIME type at {name[5:]}")

    for route in ("/assets/missing-showcase-file-00000000.js", "/api/experience", "/release-archive"):
        if response(base + route)[0] != 404:
            raise ValueError(f"unexpected public response at {route}")
    # CloudFront can map a denied method to 404. The exact route already passed GET verification above.
    if response(base + INCIDENT_ROUTE, "POST")[0] not in {403, 404, 405}:
        raise ValueError("public endpoint did not deny POST")
    if response(f"https://{store.bucket}.s3.us-east-1.amazonaws.com/live/index.html")[0] != 403:
        raise ValueError("anonymous S3 access was not denied")


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True)


def ensure_current(commit):
    if (
        git("fetch", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main").returncode
        or git("merge-base", "--is-ancestor", commit, "origin/main").returncode
        or git("diff", "--quiet", commit, "origin/main", "--", *RELEASE_PATHS).returncode
    ):
        raise ValueError("release commit is superseded or could not be verified against protected main")


def mime_type(name):
    extension = Path(name).suffix
    return CONTENT_TYPES.get(extension) or mimetypes.guess_type(name)[0] or "application/octet-stream"


def restore_publication(store, reference, snapshots, attempted, has_verified_release):
    failures = []
    for key, candidate in reversed(attempted.items()):
        snapshot = snapshots[key]
        fallback = UNAVAILABLE_VERSION if key == VERSION_KEY else UNAVAILABLE_DOCUMENT
        data = snapshot[0] if has_verified_release and snapshot is not None else fallback
        content_type = JSON_CONTENT_TYPE if key == VERSION_KEY else HTML_CONTENT_TYPE
        try:
            current = store.read(key)
        except AwsError as error:
            if error.code not in {"NoSuchKey", "404"} or snapshot is not None:
                failures.append(key)
            continue
        except Exception:
            failures.append(key)
            continue

        if current[0] == data:
            continue
        if current[0] != candidate:
            failures.append(key)
            continue
        try:
            store.put(key, data, content_type, CACHE_ENTRY, current)
        except Exception:
            failures.append(key)

    try:
        store.invalidate(f"{reference}-restore")
    except Exception:
        failures.append("CloudFront invalidation")
    if failures:
        raise RuntimeError(f"could not confirm or restore public release state for {', '.join(failures)}")


def publish(args):
    endpoint = urlsplit(args.url)
    if not endpoint.hostname or not re.fullmatch(
        r"runops\.mikegtech\.com|[a-z0-9]+\.cloudfront\.net", endpoint.hostname,
    ) or args.url != f"https://{endpoint.hostname}":
        raise ValueError("invalid showcase HTTPS endpoint")

    run = int(os.environ["GITHUB_RUN_ID"])
    attempt = int(os.environ["GITHUB_RUN_ATTEMPT"])
    sequence = int(os.environ["GITHUB_RUN_NUMBER"])
    current_commit = os.environ["GITHUB_SHA"]
    if os.environ["GITHUB_REF"] != "refs/heads/main" or os.environ["GITHUB_REPOSITORY"] != "mikegtech/RUNOPS":
        raise ValueError("publication requires trusted RUNOPS main")

    sha256 = args.digest
    if not re.fullmatch(r"[a-f0-9]{64}", sha256):
        raise ValueError("expected an exact SHA-256 artifact digest")
    reference = f"runops-{run}-{attempt}"
    archive_key = f"releases/{sha256}/showcase.tar.gz"
    store = Store()
    previous = store.read(VERSION_KEY, optional=True)
    has_verified_release = False
    if previous is not None and previous[0] != UNAVAILABLE_VERSION:
        latest = json.loads(previous[0])
        prior_order = (latest["runNumber"], latest["runAttempt"])
        if (sequence, attempt) <= prior_order:
            raise ValueError("this run has already published or been superseded")
        prior_digest = latest["artifactDigest"]
        if not re.fullmatch(r"[a-f0-9]{64}", prior_digest):
            raise ValueError("invalid prior public release digest")
        prior_receipt = store.read(f"verified/{prior_digest}.json", optional=True)
        has_verified_release = prior_receipt is not None and json.loads(prior_receipt[0]) == {
            "commit": latest["commit"], "artifactDigest": prior_digest,
        }

    if args.mode == "rollback":
        receipt = json.loads(store.read(f"verified/{sha256}.json")[0])
        archive_bytes = store.read(archive_key)[0]
        args.archive.write_bytes(archive_bytes)
    build, files = open_archive(args.archive, sha256)
    if args.mode == "publish" and build["commit"] != current_commit:
        raise ValueError("artifact does not match the approved commit")
    if args.mode == "rollback" and (receipt["commit"] != build["commit"] or receipt["artifactDigest"] != sha256):
        raise ValueError("rollback verification receipt does not match the archived release")

    event = {
        **build,
        "artifactDigest": sha256,
        "runId": run,
        "runAttempt": attempt,
        "runNumber": sequence,
        "environment": "showcase",
        "operation": args.mode,
        "deploymentResult": "failed",
        "publicVerification": "failed",
    }
    published = {**event, "deploymentResult": "published", "publicVerification": "http-passed"}
    public_version = encode_public_version(published)
    snapshots = {VERSION_KEY: previous}
    attempted = {}
    try:
        ensure_current(current_commit)
        store.remember(archive_key, args.archive.read_bytes(), "application/gzip")
        for name, content in sorted(files.items()):
            if name.startswith("site/assets/"):
                store.remember(f"live/{name[5:]}", content, mime_type(name), CACHE_ASSET)

        ensure_current(current_commit)
        for document in reversed(DOCUMENTS):
            key = f"live/{document}"
            snapshots[key] = store.read(key, optional=True)
            attempted[key] = files[f"site/{document}"]
            store.put(key, attempted[key], HTML_CONTENT_TYPE, CACHE_ENTRY, snapshots[key])
        store.invalidate(reference)
        verify_http(args.url, files, store)
        attempted[VERSION_KEY] = public_version
        store.put(VERSION_KEY, public_version, JSON_CONTENT_TYPE, CACHE_ENTRY, previous)
        code, headers, body = response(args.url + "/version.json")
        if code != 200 or "no-store" not in headers.get("Cache-Control", "") or body != public_version:
            raise ValueError("public release metadata did not match the deployed artifact")
        receipt = {"commit": build["commit"], "artifactDigest": sha256}
        store.remember(f"verified/{sha256}.json", encode(receipt), JSON_CONTENT_TYPE)
        event = published
        print(f"Published and HTTP-verified showcase artifact {sha256}")
    except Exception:
        if attempted:
            try:
                restore_publication(store, reference, snapshots, attempted, has_verified_release)
            except RuntimeError:
                event["publicVerification"] = "uncertain"
                raise
        raise
    finally:
        event["completedAt"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        args.report.write_bytes(encode(event))
        store.remember(f"receipts/{reference}.json", encode(event), JSON_CONTENT_TYPE)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["publish", "rollback"])
    parser.add_argument("archive", type=Path)
    parser.add_argument("digest")
    parser.add_argument("report", type=Path)
    parser.add_argument("--url", default="https://runops.mikegtech.com")
    publish(parser.parse_args())
