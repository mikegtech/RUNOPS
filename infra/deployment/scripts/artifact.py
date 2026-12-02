"""Build, validate and unpack the public showcase archive."""

import argparse
import gzip
import hashlib
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[3]
DEPLOYMENT = ROOT / "infra/deployment"
APP = ROOT / "apps/web"
DOCUMENTS = ("index.html", "demo/incident/index.html")
ERROR_ASSET = "assets/not-found-v1.txt"
ASSET = re.compile(r"assets/[A-Za-z0-9._-]+[-.][A-Za-z0-9_-]{8,64}\.(?:m?js|css|png|jpe?g|webp|avif|gif|svg|ico|woff2?|json)")
SENSITIVE = {
    "AWS account identifier": rb"(?<![a-z0-9])[0-9]{12}(?![a-z0-9])",
    "AWS identifier or access key": rb"arn:aws[a-z-]*:|\b(?:akia|asia)[a-z0-9]{16}\b",
    "signed AWS URL": rb"x-amz-(?:credential|signature|security-token)|https?://[^\s\"'<>]*quicksight[^\s\"'<>]*/(?:embed|embedding)",
    "token or private key": rb"eyj[a-z0-9_-]+\.[a-z0-9_-]{12,}\.[a-z0-9_-]{12,}|-----begin [a-z ]*private key-----",
    "operational API or SDK": rb"/api/(?:experience|quick|quarantine|reinstate|operations)|/_serverfn|@aws-sdk/|amazon-quicksight-embedding-sdk",
    "source map": rb"sourcemappingurl\s*=",
}
MAX_FILE = 10 * 1024 * 1024
MAX_TOTAL = 50 * 1024 * 1024


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check_sensitive(data, name):
    for label, pattern in SENSITIVE.items():
        if re.search(pattern, data, re.IGNORECASE):
            raise ValueError(f"{label} found in {name}")


class Document(HTMLParser):
    def __init__(self):
        super().__init__()
        self.public = False
        self.assets = set()

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "meta" and attrs.get("name") == "runops-showcase":
            self.public = attrs.get("content") == "public"

        if tag in {"base", "embed", "iframe", "object", "style"} or (
            tag == "script" and not attrs.get("src") and attrs.get("type") != "application/json"
        ):
            raise ValueError(f"unsupported public HTML tag {tag}")
        if any(attr.startswith("on") or attr == "style" for attr in attrs):
            raise ValueError("inline event handlers and styles conflict with the public CSP")

        if tag in {"script", "img", "source"} and attrs.get("src"):
            self.assets.add(attrs["src"])
        if tag == "link" and attrs.get("rel") in {
            "stylesheet", "icon", "preload", "modulepreload", "apple-touch-icon"
        }:
            self.assets.add(attrs.get("href", ""))


def validate_evidence(data):
    records = json.loads(data)
    if not isinstance(records, list) or not records:
        raise ValueError("provide at least one classified public evidence entry")
    ids = set()
    for record in records:
        fields = {"id", "title", "source", "classification"}
        if not isinstance(record, dict) or not fields.issubset(record):
            raise ValueError("missing evidence classification or provenance")
        identifier = record["id"]
        if not isinstance(identifier, str) or not re.fullmatch(r"[a-z0-9-]{1,70}", identifier) or identifier in ids:
            raise ValueError("invalid or duplicate evidence ID")
        ids.add(identifier)
        if not isinstance(record["title"], str) or not record["title"].strip():
            raise ValueError("give each evidence entry a title")
        if record["classification"] == "simulated" and record["source"] == "synthetic" and set(record) == fields:
            continue
        if (
            record["classification"] == "recorded"
            and record["source"] == "sanitized-aws-receipt"
            and set(record) == fields | {"reviewReference"}
            and isinstance(record["reviewReference"], str)
            and re.fullmatch(r"https://github\.com/mikegtech/RUNOPS/pull/[1-9][0-9]*", record["reviewReference"])
        ):
            continue
        raise ValueError("evidence must be synthetic or a sanitized receipt with a public review reference")


def validate_files(files):
    required = {"build.json", "evidence.json", *(f"site/{name}" for name in (*DOCUMENTS, ERROR_ASSET))}
    if not required.issubset(files):
        raise ValueError("showcase archive is missing required documents, provenance or evidence")

    for name, content in files.items():
        if name not in required and (not name.startswith("site/") or not ASSET.fullmatch(name[5:])):
            raise ValueError(f"unapproved showcase path {name}")
        if name != "build.json":
            check_sensitive(content, name)
    validate_evidence(files["evidence.json"])
    for name in DOCUMENTS:
        document = Document()
        document.feed(files[f"site/{name}"].decode())
        if not document.public or not document.assets:
            raise ValueError(f"{name} must mark itself as public and reference site assets")
        for asset in document.assets:
            if not ASSET.fullmatch(asset.removeprefix("/")) or not asset.startswith("/") or f"site{asset}" not in files:
                raise ValueError(f"{name} references an unavailable or external asset")

    build = json.loads(files["build.json"])
    if set(build) != {"commit", "version", "builtAt", "variant"}:
        raise ValueError("unexpected build metadata fields")
    if (
        not re.fullmatch(r"[a-f0-9]{40}", build["commit"])
        or not re.fullmatch(r"[A-Za-z0-9._+-]{1,64}", build["version"])
        or build["variant"] not in {"shell", "app"}
        or datetime.fromisoformat(build["builtAt"]).utcoffset() != timezone.utc.utcoffset(None)
    ):
        raise ValueError("invalid build metadata")
    return build


def build_shell(site):
    source = DEPLOYMENT / "shell"
    (site / "assets").mkdir(parents=True)
    html = (source / "index.html").read_text()
    for asset in sorted((source / "assets").iterdir()):
        content = asset.read_bytes()
        name = f"{asset.stem}-{digest(content)[:12]}{asset.suffix}"
        (site / "assets" / name).write_bytes(content)
        html = html.replace(f"/assets/{asset.name}", f"/assets/{name}")
    for name in DOCUMENTS:
        document = site / name
        document.parent.mkdir(parents=True, exist_ok=True)
        document.write_text(html)
    return source / "evidence.json"


def build_app(site, scripts):
    required = {"build:showcase", "check:showcase", "test:showcase"}
    if not required.issubset(scripts):
        raise ValueError("the public application must define its build, type check and test scripts")
    workspace = ROOT if (ROOT / "pnpm-workspace.yaml").is_file() else APP
    if not (workspace / "pnpm-lock.yaml").is_file():
        raise ValueError("a committed pnpm lockfile is required for the public application")
    subprocess.run(["pnpm", "install", "--frozen-lockfile"], cwd=workspace, check=True)
    for script in ("check:showcase", "test:showcase", "build:showcase"):
        subprocess.run(["pnpm", "run", script], cwd=APP, check=True)
    shutil.copytree(APP / "dist/showcase", site, symlinks=True)
    return APP / "showcase/evidence.json"


def build_archive(output, commit):
    if output.exists():
        raise ValueError("build output directory already exists")
    output.mkdir(parents=True)
    site = output / "site"
    package_file = APP / "package.json"
    package = json.loads(package_file.read_text()) if package_file.is_file() else {}
    scripts = package.get("scripts", {})
    variant = "app" if "build:showcase" in scripts else "shell"
    evidence = build_app(site, scripts) if variant == "app" else build_shell(site)
    (site / ERROR_ASSET).write_text("Not found\n")
    files = {
        "build.json": json.dumps({
            "commit": commit,
            "version": package.get("version", "0.1.0") if variant == "app" else "0.1.0-shell",
            "builtAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "variant": variant,
        }, sort_keys=True).encode(),
        "evidence.json": evidence.read_bytes(),
    }
    for path in site.rglob("*"):
        if path.is_symlink():
            raise ValueError("public artifacts may only contain regular files and directories")
        if path.is_file():
            if path.stat().st_size > MAX_FILE:
                raise ValueError(f"oversized public file {path.name}")
            files[f"site/{path.relative_to(site).as_posix()}"] = path.read_bytes()
    validate_files(files)
    archive = output / "showcase.tar.gz"
    with archive.open("wb") as raw, gzip.GzipFile(fileobj=raw, filename="", mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w|", format=tarfile.USTAR_FORMAT) as tar:
            for name, data in sorted(files.items()):
                member = tarfile.TarInfo(name)
                member.size = len(data)
                member.mode = 0o644
                tar.addfile(member, io.BytesIO(data))
    sha256 = digest(archive.read_bytes())
    (output / "sha256.txt").write_text(f"{sha256}\n")
    print(f"Validated showcase artifact {sha256} ({variant})")


def open_archive(archive, sha256):
    if not re.fullmatch(r"[a-f0-9]{64}", sha256) or digest(archive.read_bytes()) != sha256:
        raise ValueError("showcase artifact digest mismatch")
    files = {}
    total = 0
    with tarfile.open(archive, "r|gz") as tar:
        for entry in tar:
            total += entry.size
            if not entry.isfile() or entry.name in files or entry.size > MAX_FILE or total > MAX_TOTAL:
                raise ValueError("invalid archive entry or size exceeded")
            files[entry.name] = tar.extractfile(entry).read()
    return validate_files(files), files


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("commit")
    args = parser.parse_args()
    build_archive(args.output, args.commit)
