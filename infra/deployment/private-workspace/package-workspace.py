"""Wrap an independently verified operator archive as a Lambda event function."""

import argparse
import base64
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
from tarfile import open as open_tar
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT_FILES = {"package.json", "pnpm-lock.yaml"}
BUILD_PREFIXES = ("dist/server/", "dist/client/assets/")
LAMBDA_MAX = 250 * 1024 * 1024


def stage_archive(archive, expected, directory):
    if sha256(archive.read_bytes()).hexdigest() != expected:
        raise ValueError("operator archive digest mismatch")
    seen = set()
    entries = set()
    size = 0
    with open_tar(archive, "r:gz") as source:
        for member in source:
            name = member.name
            path = PurePosixPath(name)
            allowed = name in ROOT_FILES or name.startswith(BUILD_PREFIXES)
            if path.is_absolute() or ".." in path.parts or str(path) != name or name in seen:
                raise ValueError("noncanonical or duplicate operator archive entry")
            seen.add(name)
            if member.isdir() and (name in ("dist/server", "dist/client/assets") or allowed):
                continue
            size += member.size
            if not allowed or not member.isfile() or size > LAMBDA_MAX:
                raise ValueError("unexpected operator archive entry or size")
            output = directory / path
            output.parent.mkdir(parents=True, exist_ok=True)
            with source.extractfile(member) as contents, output.open("xb") as dest:
                shutil.copyfileobj(contents, dest)
            entries.add(name)
    if not (ROOT_FILES | {"dist/server/server.js"}) <= entries or not any(
        name.startswith("dist/client/assets/") for name in entries
    ):
        raise ValueError("operator archive is missing package metadata, server, or client assets")


def package(archive, expected, destination):
    if not re.fullmatch(r"[a-f0-9]{64}", expected):
        raise ValueError("expected a lowercase operator SHA-256")
    destination.mkdir(parents=True, exist_ok=True)
    file = destination / "workspace.zip"
    with TemporaryDirectory() as directory:
        staged = Path(directory)
        stage_archive(archive, expected, staged)
        package_json = json.loads((staged / "package.json").read_text())
        if package_json["packageManager"] != "pnpm@10.17.1":
            raise ValueError("unexpected pnpm pin in operator archive")
        node_version = subprocess.check_output(["node", "--version"], cwd=staged, text=True).strip()
        if node_version != "v24.23.0":
            raise ValueError("use Node.js 24.23.0 for the workspace deployment package")
        version = subprocess.check_output(["pnpm", "--version"], cwd=staged, text=True).strip()
        if version != "10.17.1":
            raise ValueError("use pnpm 10.17.1 for the workspace deployment package")
        subprocess.run(
            ["pnpm", "install", "--prod", "--frozen-lockfile", "--offline", "--ignore-scripts",
             "--config.node-linker=hoisted"], cwd=staged, check=True,
        )
        shutil.copyfile(Path(__file__).with_name("lambda-entry.mjs"), staged / "lambda-entry.mjs")
        total = 0
        temporary_zip = staged / "workspace.zip"
        with ZipFile(temporary_zip, "w", compression=ZIP_DEFLATED) as result:
            for path in sorted(staged.rglob("*")):
                relative = path.relative_to(staged)
                if path == temporary_zip or relative.parts[0] == "node_modules" and any(
                    component in (".bin", ".pnpm-workspace-state-v1.json", ".modules.yaml") for component in relative.parts
                ):
                    continue
                if path.is_symlink():
                    raise ValueError("runtime dependencies must be regular files")
                if not path.is_file():
                    continue
                content = path.read_bytes()
                total += len(content)
                if total > LAMBDA_MAX:
                    raise ValueError("workspace package exceeds the Lambda uncompressed limit")
                entry = ZipInfo(relative.as_posix(), (1980, 1, 1, 0, 0, 0))
                entry.external_attr = 0o100644 << 16
                result.writestr(entry, content, compress_type=ZIP_DEFLATED)
        shutil.copyfile(temporary_zip, file)
    digest = sha256(file.read_bytes()).digest()
    receipt = {
        "operatorArchiveSha256": expected, "lambdaZipSha256": digest.hex(),
        "lambdaCodeSha256": base64.b64encode(digest).decode(),
        "bytes": file.stat().st_size, "uncompressedBytes": total,
    }
    (destination / "package.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("sha256")
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    package(args.archive, args.sha256, args.destination)
