"""Readers for the Phase 3 wire formats. Archives are never extracted."""

import csv
import hashlib
import io
import json
import re
import zipfile
from contextlib import contextmanager
from pathlib import Path

import ijson
from defusedxml import ElementTree
from ijson.common import ObjectBuilder

TABLES = ("cases", "users", "participants", "devices", "evidence", "findings", "uploads", "audits")
CASE_FILES = {"manifest.json", "case.json", "devices.json", "participants.json", "evidence.json"}
CANONICAL_FILES = ("dataset.jsonl", "dataset.json", "synthetic-forensic-report.xml")
LIMIT = 1024**3
SAFE_MEMBER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*\Z")
SHA256 = re.compile(r"[0-9a-f]{64}\Z")
CSV_JSON = {"investigators", "active", "cases", "participants", "participantIds", "metadata",
            "evidenceIds", "history", "size", "count"}


class DatasetError(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise DatasetError(message)


def digest(stream):
    value = hashlib.sha256()
    for block in iter(lambda: stream.read(1024**2), b""):
        value.update(block)
    return value.hexdigest()


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


class Directory:
    def __init__(self, directory):
        self.directory = directory
        self.names = {path.name for path in directory.iterdir() if path.is_file()}

    def open(self, name):
        path = self.directory / name
        require(not path.is_symlink() and path.stat().st_size <= LIMIT, f"Unsafe or oversized file: {name}")
        return path.open("rb")


class Archive:
    def __init__(self, archive):
        self.archive = archive
        members = archive.infolist()
        require(len(members) <= 64, "Too many ZIP members")
        self.names = {member.filename for member in members}
        require(len(self.names) == len(members), "Duplicate ZIP member")
        require(sum(member.file_size for member in members) <= 2 * LIMIT, "ZIP expansion exceeds limit")
        for member in members:
            require(SAFE_MEMBER.fullmatch(member.filename) and not member.is_dir(),
                    f"Unsafe ZIP member name: {member.filename!r}")
            require(not (member.flag_bits & 1) and member.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
                    "Unsupported ZIP compression or encryption")
            require(member.file_size <= LIMIT and member.file_size <= 500 * max(member.compress_size, 1),
                    f"ZIP member exceeds expansion limits: {member.filename}")

    def open(self, name):
        return self.archive.open(name)


def read_manifest(source, name):
    with source.open(name) as stream:
        raw = stream.read(1024**2 + 1)
    require(len(raw) <= 1024**2, f"{name} is too large")
    manifest = json.loads(raw)
    require(isinstance(manifest, dict), f"Invalid {name}")
    return manifest


def check_hash(source, name, manifest):
    checksums = manifest.get("sha256")
    require(isinstance(checksums, dict), "Missing manifest checksums")
    expected = checksums.get(name)
    require(isinstance(expected, str) and SHA256.fullmatch(expected), f"Missing or invalid SHA-256 for {name}")
    with source.open(name) as stream:
        require(digest(stream) == expected, f"SHA-256 mismatch for {name}")


def check_header(header, versions, manifest):
    version = header.get("schemaVersion")
    require(type(version) is int and version in versions, "Unsupported dataset schema version")
    require(header.get("synthetic") is True, "Expected an AgentInsight synthetic dataset")
    if manifest:
        require(version == manifest.get("schemaVersion") and manifest.get("synthetic") is True,
                "Manifest schema or synthetic flag differs from the dataset")
    return version


def json_records(stream, *, object_header=True):
    """Stream root arrays without materializing the evidence table."""
    for prefix, event, value in ijson.parse(stream, use_float=True):
        if prefix == "" and event == "start_map":
            break
        raise DatasetError("Expected a JSON object")
    else:
        raise DatasetError("Empty JSON input")
    stream.seek(0)
    roots = set()
    builder = None
    table = None
    target = None
    header = {}
    for prefix, event, value in ijson.parse(stream, use_float=True):
        if builder is not None:
            builder.event(event, value)
            if prefix == target and event == "end_map":
                yield table, builder.value
                builder = None
            continue
        if prefix == "" and event == "map_key":
            require(value not in roots, f"Duplicate JSON section: {value}")
            roots.add(value)
        if prefix in ("schemaVersion", "synthetic") and event in ("boolean", "number", "string"):
            header[prefix] = value
        if prefix.endswith(".item") and prefix.count(".") == 1 and prefix.split(".")[0] in TABLES:
            require(event == "start_map", f"Expected an object in {prefix}")
            table = prefix.split(".")[0]
            target = prefix
            builder = ObjectBuilder()
            builder.event(event, value)
        if prefix in TABLES and event not in ("start_array", "end_array"):
            raise DatasetError(f"Expected {prefix} array")
    if object_header:
        yield "dataset", header


def jsonl_records(stream, *, case_report=False):
    while line := stream.readline(8 * 1024**2 + 1):
        require(len(line) <= 8 * 1024**2, "JSONL record exceeds size limit")
        item = json.loads(line)
        require(isinstance(item, dict), "Invalid JSONL record")
        table = item.get("table")
        require(isinstance(table, str), "Missing JSONL table")
        if case_report:
            require(table in {"dataset", "cases", "participants", "devices", "evidence"}, "Unexpected case JSONL table")
        if table in TABLES or table == "dataset":
            yield table, item.get("record")


def xml_records(stream, *, case_report=False):
    stack = []
    current_table = None
    seen = set()
    for event, element in ElementTree.iterparse(stream, ("start", "end"), forbid_dtd=True):
        if event == "start":
            stack.append(element)
            require(len(stack) <= 4, "Unexpected XML nesting")
            if len(stack) == 1:
                root = "ForensicExtractionReport" if case_report else "SyntheticForensicReport"
                require(element.tag == root, "Unsupported XML report root")
                try:
                    version = int(element.attrib.get("schemaVersion", ""))
                except ValueError as exc:
                    raise DatasetError("Invalid XML schema version") from exc
                yield "dataset", {"schemaVersion": version, "synthetic": element.attrib.get("synthetic") == "true"}
            elif len(stack) == 2 and element.tag == "Table":
                current_table = element.attrib.get("name")
                if case_report:
                    require(current_table in {"case", "participants", "devices", "evidence"}, "Unexpected case XML table")
                    if current_table == "case":
                        current_table = "cases"
                require(current_table not in seen, "Duplicate XML table")
                seen.add(current_table)
            continue
        if len(stack) == 3 and stack[-2].tag == "Table":
            require(element.tag == "Record", "Invalid XML table child")
            if current_table in TABLES:
                record = {}
                for field in element:
                    key = field.attrib.get("name")
                    require(field.tag == "Field" and field.attrib.get("encoding") == "json"
                            and key and key not in record, "Invalid or duplicate XML field")
                    record[key] = json.loads(field.text or "")
                require(element.attrib.get("id") == record.get("id"), "XML record identifiers disagree")
                yield current_table, record
        if len(stack) in (2, 3):
            stack[-2].remove(element)
        stack.pop()


def csv_records(source, files):
    csv.field_size_limit(8 * 1024**2)
    for name in files:
        table = name.removesuffix(".csv")
        with source.open(name) as raw, io.TextIOWrapper(raw, encoding="utf-8-sig", newline="") as stream:
            reader = csv.DictReader(stream, strict=True)
            columns = reader.fieldnames or []
            require("id" in columns and len(columns) == len(set(columns)), f"Invalid CSV header in {name}")
            for row in reader:
                require(None not in row and None not in row.values(), f"Invalid CSV row in {name}")
                yield table, {key: json.loads(value) if key in CSV_JSON and value else value
                              for key, value in row.items() if value != "" or key in {"content", "notes", "hash"}}


def bulk_records(source, selected, manifest):
    if selected.endswith(".csv"):
        require(manifest, "CSV requires a bulk manifest")
        files = [f"{table}.csv" for table in TABLES if f"{table}.csv" in source.names]
        require("evidence.csv" in files, "Missing evidence.csv")
        for name in files:
            check_hash(source, name, manifest)
        yield "dataset", manifest
        yield from csv_records(source, files)
        return
    if manifest:
        check_hash(source, selected, manifest)
    with source.open(selected) as stream:
        if selected.endswith(".jsonl"):
            yield from jsonl_records(stream)
        elif selected.endswith(".json"):
            yield from json_records(stream)
        else:
            yield from xml_records(stream)


@contextmanager
def open_bulk(path: Path):
    if not path.is_dir() and path.suffix.lower() == ".zip":
        directory = Directory(path.parent)
        outer = read_manifest(directory, "manifest.json") if "manifest.json" in directory.names else {}
        if path.name in (outer.get("sha256") or {}):
            check_hash(directory, path.name, outer)
        else:
            outer = {}
        require(path.stat().st_size <= LIMIT, "ZIP file exceeds limit")
        with zipfile.ZipFile(path) as archive:
            source = Archive(archive)
            require("package-info.json" in source.names, "Expected a Phase 3 bulk ZIP")
            inner = read_manifest(source, "package-info.json")
            require(inner.get("format") == "AgentInsight synthetic forensic package", "Invalid bulk ZIP format")
            selected = next((name for name in CANONICAL_FILES if name in source.names), "evidence.csv")
            if outer:
                require(outer.get("schemaVersion") == inner.get("schemaVersion"), "ZIP manifest versions disagree")
                for name, expected in inner.get("sha256", {}).items():
                    require(outer["sha256"].get(name) == expected, f"ZIP manifests disagree for {name}")
            manifest = {**inner, **{key: outer[key] for key in ("counts", "evidenceByType") if key in outer}}
            yield "zip:" + selected, manifest, bulk_records(source, selected, manifest)
        return
    source = Directory(path if path.is_dir() else path.parent)
    selected = (next((name for name in CANONICAL_FILES if name in source.names), "evidence.csv")
                if path.is_dir() else path.name)
    require(selected in source.names and Path(selected).suffix.lower() in (".json", ".jsonl", ".xml", ".csv"),
            "No supported bulk dataset file")
    manifest = read_manifest(source, "manifest.json") if "manifest.json" in source.names else {}
    yield Path(selected).suffix[1:], manifest, bulk_records(source, selected, manifest)


def case_records(source):
    require(source.names == CASE_FILES, "Unexpected case ZIP contents")
    manifest = read_manifest(source, "manifest.json")
    require(manifest.get("format") == "AgentInsight forensic extraction report" and manifest.get("compatibleWithUFDR") is False,
            "Unexpected case package format")
    check_header(manifest, {1}, manifest)
    for name in sorted(CASE_FILES - {"manifest.json"}):
        check_hash(source, name, manifest)
    with source.open("case.json") as file:
        raw = file.read(1024**2 + 1)
        require(len(raw) <= 1024**2, "case.json is too large")
        case = json.loads(raw)
    require(isinstance(case, dict) and manifest.get("caseId") == case.get("id"), "Package case ID mismatch")
    yield "cases", case
    for table in ("participants", "devices", "evidence"):
        with source.open(table + ".json") as file:
            require(file.read(64).lstrip().startswith(b"["), f"Expected {table} JSON array")
            file.seek(0)
            for row in ijson.items(file, "item", use_float=True):
                yield table, row
