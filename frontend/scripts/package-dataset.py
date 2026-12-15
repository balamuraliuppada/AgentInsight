"""Build a ZIP with fixed entry timestamps and streamed file contents."""

import shutil
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def main():
    directory, archive, *entries = sys.argv[1:]
    root = Path(directory)
    with ZipFile(root / archive, mode="x", allowZip64=True) as package:
        for name in sorted(entries):
            source = root / name
            entry = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            entry.compress_type = ZIP_DEFLATED
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            entry.file_size = source.stat().st_size
            with source.open("rb") as contents, package.open(entry, mode="w") as destination:
                shutil.copyfileobj(contents, destination, length=1024 * 1024)


if __name__ == "__main__":
    main()
