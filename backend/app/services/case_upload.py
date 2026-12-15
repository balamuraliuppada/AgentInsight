"""Adapt standalone Phase 3 case exports to the Phase 4 staging service."""
import json
from collections import Counter
from time import perf_counter
from zipfile import ZipFile

from app.services.dataset_import.formats import (
    Directory, check_hash, csv_records, jsonl_records, read_manifest, require, xml_records,
)
from app.services.dataset_import.importer import _write, import_case, package_snapshot
from app.services.dataset_import.staging import stage

CASE_TABLES = {"cases", "participants", "devices", "evidence"}
CSV_FILES = ("case.csv", "participants.csv", "devices.csv", "evidence.csv")


def json_case(path):
    data = json.loads(path.read_bytes())
    require(isinstance(data, dict) and set(data) == {"manifest", "case", "participants", "devices", "evidence"},
            "Expected a standalone AgentInsight case report")
    manifest = data["manifest"]
    require(isinstance(manifest, dict) and manifest.get("synthetic") is True and manifest.get("schemaVersion") == 1
            and manifest.get("compatibleWithUFDR") is False and manifest.get("caseId") == data["case"].get("id"),
            "Invalid standalone case manifest")
    yield "dataset", manifest
    yield "cases", data["case"]
    for table in ("participants", "devices", "evidence"):
        require(isinstance(data[table], list), "Invalid case report table")
        for row in data[table]:
            yield table, row


def csv_case(directory):
    source = Directory(directory)
    require(set(CSV_FILES) <= source.names, "CSV upload requires case.csv, participants.csv, devices.csv and evidence.csv")
    manifest = read_manifest(source, "manifest.json")
    require(manifest.get("synthetic") is True and manifest.get("schemaVersion") == 1
            and manifest.get("compatibleWithUFDR") is False, "Invalid standalone CSV manifest")
    for name in CSV_FILES:
        check_hash(source, name, manifest)
    yield "dataset", manifest
    for kind, row in csv_records(source, CSV_FILES):
        yield "cases" if kind == "case" else kind, row


def scoped_records(records):
    for table, row in records:
        require(table in CASE_TABLES or table == "dataset", "Upload includes non-evidence data")
        yield table, row


def local_manifest(spool):
    header = spool.header or {}
    require(header.get("synthetic") is True and header.get("schemaVersion") in (1, 2), "Invalid case report header")
    cases = list(spool.rows("cases"))
    require(len(cases) == 1 and header.get("caseId", cases[0]["id"]) == cases[0]["id"], "Expected one source case")
    if "sources" in header and "counts" in header:
        return {**header, "schemaVersion": 1}
    sources = Counter((row.get("sourceFile"), row.get("deviceId")) for row in spool.rows("evidence"))
    return {"synthetic": True, "schemaVersion": 1, "counts": dict(spool.counts),
            "sources": [{"name": name, "deviceId": device, "count": count}
                        for (name, device), count in sources.items()]}


def ingest(engine, path, target, storage, *, authorize, actor, csv_directory=None):
    if path.suffix == ".zip" and csv_directory is None:
        return import_case(engine, path, target, storage, progress=lambda _: None, authorize=authorize, actor=actor)
    started = perf_counter()
    with package_snapshot(path, storage) as (snapshot, checksum, storage_key, retain):
        with snapshot.open("rb") as stream:
            if csv_directory is not None:
                records = csv_case(csv_directory)
                format_ = "case-csv"
            else:
                reads = {".json": lambda: json_case(snapshot), ".jsonl": lambda: jsonl_records(stream, case_report=True),
                         ".xml": lambda: xml_records(stream, case_report=True)}
                records = reads[path.suffix]()
                format_ = "case-" + path.suffix[1:]
            with stage(scoped_records(records)) as spool:
                return _write(engine, spool, local_manifest(spool), format_, started, lambda _: None,
                              target=target, package=(checksum, storage_key, retain), authorize=authorize, actor=actor)


def retain_csv_bundle(directory):
    path = directory / "originals.zip"
    with ZipFile(path, "x") as archive:
        for filename in (*CSV_FILES, "manifest.json"):
            archive.write(directory / filename, filename)
    return path
