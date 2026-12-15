"""Transactional imports for Phase 3 corpora and standalone case ZIPs."""

import hashlib
import os
import zipfile
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from tempfile import NamedTemporaryFile
from time import perf_counter
from uuid import UUID, uuid4, uuid5

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import insert

from app.models import schema_v1 as db
from app.services.dataset_import.formats import (
    LIMIT, Archive, DatasetError, case_records, digest, json_bytes, open_bulk, read_manifest, require,
)
from app.services.dataset_import.staging import stage, utc, validate

BATCH_SIZE = 1000


@dataclass(frozen=True)
class ImportResult:
    import_id: UUID
    duplicate: bool
    cases: int
    evidence: int
    elapsed_seconds: float
    package_sha256: str | None = None


def scoped_id(case_id, kind, external_id):
    return uuid5(case_id, f"{kind}:{external_id}")


def source_time(row, key):
    return utc(row[key], calendar_date=True) if row.get(key) else None


@contextmanager
def package_snapshot(path, storage):
    suffix = path.suffix.lower()
    require(path.is_file() and suffix in {".zip", ".json", ".jsonl", ".xml"}, "Unsupported case file")
    root = storage / "case-packages"
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    hash_ = hashlib.sha256()
    size = 0
    with NamedTemporaryFile(dir=root, delete=False) as target:
        temporary = Path(target.name)
        try:
            with path.open("rb") as source:
                for block in iter(lambda: source.read(1024**2), b""):
                    size += len(block)
                    require(size <= LIMIT, "Case ZIP exceeds size limit")
                    hash_.update(block)
                    target.write(block)
            target.flush()
            os.fsync(target.fileno())
            target.close()
            checksum = hash_.hexdigest()
            final = root / (checksum + suffix)

            def retain():
                try:
                    os.link(temporary, final)
                except FileExistsError:
                    with final.open("rb") as stream:
                        require(digest(stream) == checksum, "Existing retained package has a different checksum")

            yield temporary, checksum, f"case-packages/{final.name}", retain
        finally:
            target.close()
            temporary.unlink(missing_ok=True)


def import_bulk(engine, path: Path, progress=print):
    started = perf_counter()
    with open_bulk(path) as (format_, manifest, records), stage(records) as spool:
        progress(f"Staged {spool.counts['evidence']:,} evidence records ({format_})")
        return _write(engine, spool, manifest, format_, started, progress)


def import_case(engine, path: Path, target: UUID, storage: Path, progress=print, *, authorize=None, actor=None):
    started = perf_counter()
    with package_snapshot(path, storage) as (temporary, checksum, storage_key, retain):
        with zipfile.ZipFile(temporary) as archive:
            source = Archive(archive)
            require("manifest.json" in source.names, "Missing case package manifest")
            manifest = read_manifest(source, "manifest.json")
            with stage(case_records(source)) as spool:
                progress(f"Staged {spool.counts['evidence']:,} case evidence records")
                return _write(engine, spool, manifest, "case-zip", started, progress, target=target,
                              package=(checksum, storage_key, retain), authorize=authorize, actor=actor)


def _write(engine, spool, manifest, format_, started, progress, *, target=None, package=None, authorize=None, actor=None):
    version, cases, people, devices, sources = validate(spool, manifest, case_package=target is not None)
    fingerprint = spool.fingerprint(version)
    counts = {"cases": len(cases), "evidence": spool.counts["evidence"]}
    checksum, storage_key, retain = package or (None, None, None)
    with engine.begin() as conn:
        if target is not None:
            require(conn.scalar(sa.select(db.cases.c.id).where(db.cases.c.id == target).with_for_update()),
                    "Target database case does not exist")
        if authorize is not None:
            authorize(conn)
        batch = conn.scalar(insert(db.imports).values(
            scope=str(target) if target else "bulk", digest=fingerprint, format=format_, target_case_id=target,
            package_sha256=checksum, storage_key=storage_key, schema_version=version, counts=counts,
        ).on_conflict_do_nothing(index_elements=["scope", "digest"]).returning(db.imports.c.id))
        if batch is None:
            existing = conn.execute(sa.select(db.imports).where(
                db.imports.c.scope == (str(target) if target else "bulk"), db.imports.c.digest == fingerprint,
            )).mappings().one()
            return ImportResult(existing["id"], True, existing["counts"]["cases"], existing["counts"]["evidence"],
                                perf_counter() - started, existing["package_sha256"])

        case_ids = {external: target or uuid4() for external in cases}
        if target is None:
            conn.execute(db.cases.insert(), [{
                "id": case_ids[external], "external_id": external, "source_namespace": fingerprint,
                "title": row["title"], "description": row.get("description"), "category": row.get("category"),
                "city": row.get("city"), "priority": row.get("priority"), "status": row.get("status") or "Open",
                "source_created_at": source_time(row, "created"), "source_updated_at": source_time(row, "updated"),
            } for external, row in cases.items()])
        conn.execute(db.import_cases.insert(), [
            {"import_id": batch, "case_id": case_id, "target_case_id": target} for case_id in case_ids.values()
        ])
        _write_identities(conn, case_ids, people, devices, reconcile=target is not None)
        upload_ids = {key: uuid4() for key in sources}
        conn.execute(db.uploads.insert(), [{
            "id": upload_ids[case, name], "case_id": case_ids[case], "import_id": batch,
            "device_id": scoped_id(case_ids[case], "device", row["deviceId"]),
            "external_id": row.get("id"), "source_filename": name, "byte_size": row.get("size"),
            "source_sha256": row.get("hash") or None, "record_count": row["count"],
            "source_timestamp": source_time(row, "date"),
        } for (case, name), row in sources.items()])
        _write_evidence(conn, spool, case_ids, upload_ids, checksum, progress)
        if target is None:
            _write_findings(conn, spool, case_ids)
        conn.execute(db.audits.insert(), [{
            "case_id": case_id, "import_id": batch, "action": "case_package_imported" if target else "bulk_dataset_imported",
            "actor_id": actor,
            "details": {"sourceCaseId": external, "datasetDigest": fingerprint, "packageSha256": checksum},
        } for external, case_id in case_ids.items()])
        if retain:
            retain()
    return ImportResult(batch, False, counts["cases"], counts["evidence"], perf_counter() - started, checksum)


def _write_identities(conn, case_ids, people, devices, *, reconcile):
    people_rows = [{
        "id": scoped_id(case_ids[case], "participant", external), "case_id": case_ids[case], "external_id": external,
        "name": row["name"], "phone": row.get("phone"), "email": row.get("email"),
    } for (case, external), row in people.items()]
    device_rows = [{
        "id": scoped_id(case_ids[case], "device", external), "case_id": case_ids[case], "external_id": external,
        "owner_id": scoped_id(case_ids[case], "participant", row["ownerId"]) if row.get("ownerId") else None,
        "name": row["name"], "manufacturer": row.get("manufacturer"), "model": row.get("model"),
        "operating_system": row.get("operatingSystem"), "os_version": row.get("osVersion"),
    } for (case, external), row in devices.items()]
    for table, rows in ((db.participants, people_rows), (db.devices, device_rows)):
        if not rows:
            continue
        if not reconcile:
            conn.execute(table.insert(), rows)
            continue
        conn.execute(insert(table).on_conflict_do_nothing(index_elements=["case_id", "external_id"]), rows)
        existing = {row["id"]: row for row in conn.execute(sa.select(table).where(
            table.c.id.in_([row["id"] for row in rows])
        )).mappings()}
        for row in rows:
            require(row["id"] in existing and all(existing[row["id"]][key] == value for key, value in row.items()),
                    f"Conflicting {table.name} identity {row['external_id']!r} in target case")


def _write_evidence(conn, spool, case_ids, upload_ids, checksum, progress):
    records, links = [], []
    written = 0
    for row in spool.rows("evidence"):
        scope = row["caseId"]
        case_id = case_ids[scope]
        identifier = scoped_id(case_id, "evidence", row["id"])
        records.append({
            "id": identifier, "case_id": case_id, "external_id": row["id"],
            "device_id": scoped_id(case_id, "device", row["deviceId"]), "upload_id": upload_ids[scope, row["sourceFile"]],
            "category": row["type"], "application": row["application"], "content": row["content"],
            "recorded_at": utc(row["timestamp"]), "original_timestamp": row["originalTimestamp"],
            "source_filename": row["sourceFile"], "original_record_id": row["originalRecordId"],
            "metadata": row["metadata"], "provenance": {"sourceCaseId": scope, "packageSha256": checksum, "synthetic": True},
            "record_sha256": hashlib.sha256(json_bytes(row)).hexdigest(),
        })
        links.extend({
            "case_id": case_id, "evidence_id": identifier, "position": index,
            "participant_id": scoped_id(case_id, "participant", participant),
        } for index, participant in enumerate(row["participantIds"]))
        if len(records) == BATCH_SIZE:
            _insert_records(conn, records, links)
            written += len(records)
            records.clear()
            links.clear()
            if written % 10_000 == 0:
                progress(f"Inserted {written:,} evidence records (transaction pending)")
    _insert_records(conn, records, links)


def _insert_records(conn, records, links):
    if records:
        conn.execute(db.evidence.insert(), records)
    if links:
        conn.execute(db.evidence_participants.insert(), links)


def _write_findings(conn, spool, case_ids):
    for row in spool.rows("findings"):
        case_id = case_ids[row["caseId"]]
        identifier = conn.scalar(db.findings.insert().values(
            case_id=case_id, external_id=row["id"], title=row["title"], description=row["description"],
            notes=row.get("notes"), provenance={"sourceStatus": row.get("status"), "synthetic": True},
        ).returning(db.findings.c.id))
        conn.execute(db.finding_evidence.insert(), [{
            "case_id": case_id, "finding_id": identifier, "evidence_id": scoped_id(case_id, "evidence", ref),
        } for ref in row["evidenceIds"]])
