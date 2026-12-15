"""Bounded-memory staging, shared by the bulk and case import paths."""

import hashlib
import json
import sqlite3
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from app.models.schema_v1 import EVIDENCE_TYPES
from app.services.dataset_import.formats import (
    DatasetError, SAFE_MEMBER, SHA256, TABLES, check_header, json_bytes, require,
)


def text(row, key, *, allow_empty=False):
    value = row.get(key)
    require(isinstance(value, str) and "\x00" not in value and (allow_empty or value.strip()),
            f"Invalid {key} on {row.get('id')!r}")
    return value


def list_field(row, key):
    value = row.get(key)
    require(isinstance(value, list), f"{key} must be an array on {row.get('id')!r}")
    return value


def nonnegative(value, label):
    require(type(value) is int and value >= 0, f"Invalid {label}")
    return value


def utc(value, *, calendar_date=False):
    require(isinstance(value, str), "Expected a timestamp string")
    result = datetime.fromisoformat(value)
    if calendar_date and len(value) == 10:
        return result.replace(tzinfo=timezone.utc)
    require(result.tzinfo is not None and "T" in value, f"Timestamp must include an offset: {value!r}")
    return result.astimezone(timezone.utc)


class Spool:
    def __init__(self, connection):
        self.connection = connection
        connection.execute("""
            CREATE TABLE records (kind TEXT, scope TEXT, id TEXT, payload BLOB,
                PRIMARY KEY(kind, scope, id)) WITHOUT ROWID
        """)
        self.counts = Counter()
        self.header = None

    def collect(self, records):
        for table, row in records:
            require(isinstance(row, dict), f"Invalid row in {table}")
            if table == "dataset":
                require(self.header is None, "Multiple dataset headers")
                self.header = row
                continue
            if table not in TABLES:
                continue
            scope = "" if table in ("cases", "users") else text(row, "caseId")
            key = text(row, "id")
            try:
                self.connection.execute("INSERT INTO records VALUES (?, ?, ?, ?)",
                                        (table, scope, key, json_bytes(row)))
            except sqlite3.IntegrityError as exc:
                raise DatasetError(f"Duplicate {table} ID {key!r} in {scope!r}") from exc
            self.counts[table] += 1
        self.connection.commit()

    def rows(self, table):
        cursor = self.connection.execute("SELECT payload FROM records WHERE kind=? ORDER BY scope, id", (table,))
        for (payload,) in cursor:
            yield json.loads(payload)

    def contains(self, table, case, key):
        return self.connection.execute(
            "SELECT 1 FROM records WHERE kind=? AND scope=? AND id=?", (table, case, key)
        ).fetchone() is not None

    def fingerprint(self, version):
        hash_ = hashlib.sha256(f"agentinsight:{version}\n".encode())
        cursor = self.connection.execute("SELECT kind, payload FROM records ORDER BY kind, scope, id")
        for table, payload in cursor:
            hash_.update(table.encode() + b":" + payload + b"\n")
        return hash_.hexdigest()


@contextmanager
def stage(records):
    with TemporaryDirectory(prefix="agentinsight-import-") as directory:
        connection = sqlite3.connect(Path(directory) / "records.sqlite")
        try:
            spool = Spool(connection)
            spool.collect(records)
            yield spool
        finally:
            connection.close()


def validate(spool, manifest, *, case_package):
    version = check_header(manifest if case_package else spool.header or {}, {1} if case_package else {1, 2}, manifest)
    expected_counts = manifest.get("counts")
    require(expected_counts is None or isinstance(expected_counts, dict), "Invalid manifest counts")
    if case_package:
        require(isinstance(expected_counts, dict) and
                {"cases", "participants", "devices", "evidence"} <= expected_counts.keys(),
                "Missing case package counts")
    for table in TABLES:
        if expected_counts is not None:
            require(spool.counts[table] == nonnegative(expected_counts.get(table, 0), f"{table} count"),
                    f"Manifest record count mismatch for {table}")
    cases = {row["id"]: row for row in spool.rows("cases")}
    require(cases and spool.counts["evidence"], "Expected cases and evidence records")
    require(not case_package or len(cases) == 1, "Case package must have exactly one case")
    for row in cases.values():
        text(row, "title")
        for key in ("created", "updated"):
            if row.get(key):
                utc(row[key], calendar_date=True)

    def scoped_key(row):
        require(row["caseId"] in cases, f"Unknown case on {row['id']}")
        return row["caseId"], row["id"]

    people = {scoped_key(row): row for row in spool.rows("participants")}
    for row in people.values():
        text(row, "name")
    devices = {scoped_key(row): row for row in spool.rows("devices")}
    for (case, _), row in devices.items():
        text(row, "name")
        owner = row.get("ownerId")
        require((not case_package and not owner) or (case, owner) in people, f"Unknown device owner on {row['id']}")

    users = set()
    for row in spool.rows("users"):
        users.add(text(row, "name"))
        require(all(isinstance(case, str) and case in cases for case in list_field(row, "cases")),
                f"Unknown user case on {row['id']}")

    sources = {}
    for row in spool.rows("uploads"):
        key = (scoped_key(row)[0], text(row, "name"))
        require(key not in sources and SAFE_MEMBER.fullmatch(key[1]), f"Invalid or duplicate source: {key[1]}")
        nonnegative(row.get("count"), "upload record count")
        if row.get("size") is not None:
            nonnegative(row["size"], "upload byte size")
        if row.get("hash"):
            require(isinstance(row["hash"], str) and SHA256.fullmatch(row["hash"]), "Invalid upload SHA-256")
        if row.get("date"):
            utc(row["date"], calendar_date=True)
        sources[key] = row
    if case_package:
        case = next(iter(cases))
        for source in list_field(manifest, "sources"):
            require(isinstance(source, dict), "Invalid case source")
            name = text(source, "name")
            require(SAFE_MEMBER.fullmatch(name) and (case, name) not in sources, "Invalid or duplicate case source")
            require((case, text(source, "deviceId")) in devices, "Unknown case source device")
            nonnegative(source.get("count"), "source record count")
            sources[case, name] = source

    source_counts = Counter()
    category_counts = Counter()
    for row in spool.rows("evidence"):
        case, identifier = scoped_key(row)
        device_id = text(row, "deviceId")
        require((case, device_id) in devices, f"Unknown device for {identifier}")
        key = (case, text(row, "sourceFile"))
        require(key in sources, f"Missing source upload for {identifier}")
        source = sources[key]
        require(source.setdefault("deviceId", device_id) == device_id, f"Source crosses devices for {identifier}")
        source_counts[key] += 1
        category = text(row, "type")
        require(category in EVIDENCE_TYPES, f"Unknown evidence category for {identifier}")
        category_counts[category] += 1
        text(row, "application")
        text(row, "content", allow_empty=True)
        text(row, "originalRecordId")
        recorded = utc(row.get("timestamp"))
        require(recorded == utc(row.get("originalTimestamp")), f"Timestamp mismatch for {identifier}")
        if source.get("date"):
            source_date = source["date"]
            upper = utc(source_date, calendar_date=True)
            require(recorded.date() <= upper.date() if len(source_date) == 10 else recorded <= upper,
                    f"Upload predates evidence: {identifier}")
        participant_ids = list_field(row, "participantIds")
        names = list_field(row, "participants")
        require(len(participant_ids) == len(names) and
                all(isinstance(pid, str) and (case, pid) in people and people[case, pid]["name"] == name
                    for pid, name in zip(participant_ids, names)), f"Participant mismatch for {identifier}")
        metadata = row.get("metadata")
        require(isinstance(metadata, dict), f"Expected metadata object for {identifier}")
        if case_package:
            require(participant_ids and participant_ids[0] == devices[case, device_id]["ownerId"],
                    f"Device owner mismatch for {identifier}")
            if "senderId" in metadata:
                require(metadata["senderId"] in participant_ids, f"Unknown sender for {identifier}")
    for key, row in sources.items():
        require(source_counts[key] == row["count"] and row.get("deviceId"), f"Source record count mismatch: {key[1]}")
    if "evidenceByType" in manifest:
        categories = manifest["evidenceByType"]
        require(isinstance(categories, dict)
                and Counter({key: nonnegative(value, "evidence category count")
                             for key, value in categories.items()}) == category_counts,
                "Evidence category counts do not match manifest")

    for row in spool.rows("findings"):
        case, _ = scoped_key(row)
        refs = list_field(row, "evidenceIds")
        require(refs and all(isinstance(ref, str) and spool.contains("evidence", case, ref) for ref in refs)
                and len(set(refs)) == len(refs), f"Invalid finding references on {row['id']}")
        text(row, "title")
        text(row, "description", allow_empty=True)
    for row in spool.rows("audits"):
        case, _ = scoped_key(row)
        require(text(row, "user") in users and spool.contains("evidence", case, text(row, "resource")),
                f"Invalid audit references on {row['id']}")
    return version, cases, people, devices, sources
