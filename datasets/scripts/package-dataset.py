"""Build a ZIP with fixed entry timestamps and streamed file contents."""

import hashlib
import json
import shutil
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def verify_case(path):
    expected = {"manifest.json", "case.json", "devices.json", "participants.json", "evidence.json"}
    with ZipFile(path, mode="r") as package:
        names = package.namelist()
        if len(names) != len(expected) or set(names) != expected:
            raise ValueError(f"Unexpected case package entries in {path.name}")
        manifest = json.loads(package.read("manifest.json"))
        if manifest.get("synthetic") is not True or set(manifest["sha256"]) != expected - {"manifest.json"}:
            raise ValueError(f"Invalid case manifest in {path.name}")
        for name, checksum in manifest["sha256"].items():
            with package.open(name) as source:
                digest = hashlib.sha256()
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    digest.update(chunk)
                if digest.hexdigest() != checksum:
                    raise ValueError(f"Checksum mismatch for {name} in {path.name}")


def main():
    directory, archive, *entries = sys.argv[1:]
    case_package = "--verify-case" in entries
    if case_package:
        entries.remove("--verify-case")
    root = Path(directory)
    path = root / archive
    with ZipFile(path, mode="x", allowZip64=True) as package:
        for name in sorted(entries):
            source = root / name
            entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.compress_type = ZIP_DEFLATED
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            entry.file_size = source.stat().st_size
            with source.open("rb") as contents, package.open(entry, mode="w") as destination:
                shutil.copyfileobj(contents, destination, length=1024 * 1024)
    if case_package:
        verify_case(path)


if __name__ == "__main__":
    main()
