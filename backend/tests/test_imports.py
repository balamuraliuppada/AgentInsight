import hashlib
import json
import zipfile
from pathlib import Path

import pytest
import ijson
import sqlalchemy as sa
from defusedxml.common import DTDForbidden

from app.models import schema_v1 as db
from app.services.dataset_import.formats import Archive, DatasetError, check_hash, Directory, json_records, xml_records
from app.services.dataset_import.importer import import_bulk, import_case
from conftest import migrate

DATASETS = Path(__file__).resolve().parents[2] / "datasets" / "generated-dataset"


def case_data():
    return {
        "cases": [{"id": "CASE-EXAMPLE", "title": "Document review"}],
        "participants": [{"id": "P-1", "caseId": "CASE-EXAMPLE", "name": "Anika Rao"}],
        "devices": [{"id": "D-1", "caseId": "CASE-EXAMPLE", "ownerId": "P-1", "name": "Pixel 7a"}],
        "evidence": [{
            "id": "EV-1", "caseId": "CASE-EXAMPLE", "deviceId": "D-1", "type": "SMS",
            "application": "Messages", "participants": ["Anika Rao"], "participantIds": ["P-1"],
            "content": "Can you bring the notes?", "timestamp": "2025-07-03T09:03:00.000Z",
            "originalTimestamp": "2025-07-03T14:33:00.000+05:30", "sourceFile": "messages.json",
            "originalRecordId": "1", "metadata": {"senderId": "P-1"},
        }],
    }


def make_zip(path, data, *, checksum_override=None, extra=None):
    files = {"case.json": json.dumps(data["cases"][0]).encode()}
    for kind in ("devices", "participants", "evidence"):
        files[kind + ".json"] = json.dumps(data[kind]).encode()
    manifest = {
        "format": "AgentInsight forensic extraction report", "compatibleWithUFDR": False,
        "schemaVersion": 1, "synthetic": True, "caseId": "CASE-EXAMPLE",
        "counts": {kind: len(records) for kind, records in data.items()},
        "sources": [{"name": "messages.json", "deviceId": "D-1", "count": len(data["evidence"])}],
        "sha256": {name: hashlib.sha256(raw).hexdigest() for name, raw in files.items()},
    }
    if checksum_override:
        manifest["sha256"]["evidence.json"] = checksum_override
    files["manifest.json"] = json.dumps(manifest).encode()
    with zipfile.ZipFile(path, "w") as archive:
        for name, raw in files.items():
            archive.writestr(name, raw)
        if extra:
            archive.writestr(extra, "{}")
    return path


def new_target(engine):
    with engine.begin() as conn:
        return conn.scalar(db.cases.insert().values(source_namespace="manual", title="Package target").returning(db.cases.c.id))


def count(engine, table, case_id=None):
    statement = sa.select(sa.func.count()).select_from(table)
    if case_id is not None:
        statement = statement.where(table.c.case_id == case_id)
    with engine.connect() as conn:
        return conn.scalar(statement)


def test_checksum_mismatch_and_forbidden_xml(tmp_path):
    (tmp_path / "dataset.json").write_bytes(b"{}")
    with pytest.raises(DatasetError, match="SHA-256 mismatch"):
        check_hash(Directory(tmp_path), "dataset.json", {"sha256": {"dataset.json": "0" * 64}})
    xml = tmp_path / "record.xml"
    xml.write_text('<!DOCTYPE SyntheticForensicReport><SyntheticForensicReport/>')
    with xml.open("rb") as stream, pytest.raises(DTDForbidden):
        list(xml_records(stream))


def test_zip_rejects_unstructured_member_name(tmp_path):
    path = make_zip(tmp_path / "unexpected.zip", case_data(), extra="nested/extra.json")
    with zipfile.ZipFile(path) as archive, pytest.raises(DatasetError, match="Unsafe ZIP member"):
        Archive(archive)


def test_invalid_json_is_rejected(tmp_path):
    file = tmp_path / "dataset.json"
    file.write_bytes(b'{"schemaVersion":2,"synthetic":true,"evidence":[')
    with file.open("rb") as stream, pytest.raises(ijson.JSONError):
        list(json_records(stream))


@pytest.mark.integration
def test_migration_round_trip_and_vector(disposable_database):
    with disposable_database() as engine:
        migrate(engine)
        with engine.connect() as conn:
            assert conn.scalar(sa.text("SELECT extversion FROM pg_extension WHERE extname='vector'"))
            assert conn.scalar(sa.text("SELECT vector_dims(CAST(:v AS vector))"), {"v": "[1,0]"}) == 2
            assert len(sa.inspect(conn).get_table_names()) == len(db.metadata.tables) + 1
        migrate(engine, direction="downgrade")
        assert set(sa.inspect(engine).get_table_names()) == {"alembic_version"}
        migrate(engine)
        assert count(engine, db.roles) == 3


@pytest.mark.integration
def test_phase3_bulk_formats_and_duplicate(migrated_database):
    directory = DATASETS / "verified-1k"
    if not directory.is_dir():
        pytest.skip("Local Phase 3 verified-1k files are absent")
    engine = migrated_database
    prior = count(engine, db.evidence)
    result = import_bulk(engine, directory, progress=lambda _: None)
    assert not result.duplicate and result.evidence == 1000
    for filename in ("dataset.json", "evidence.csv", "synthetic-forensic-report.xml", "synthetic-forensic-report.zip"):
        repeated = import_bulk(engine, directory / filename, progress=lambda _: None)
        assert repeated.duplicate and repeated.import_id == result.import_id, filename
    assert count(engine, db.evidence) == prior + 1000
    assert count(engine, db.users) == 0
    assert count(engine, db.findings) >= 30
    with engine.connect() as conn:
        assert not any("evaluation" in name for name in sa.inspect(conn).get_table_names())
        assert set(conn.scalars(sa.select(db.findings.c.status))) == {"Pending Human Review"}


@pytest.mark.integration
def test_case_import_isolated_and_immutable(migrated_database, tmp_path):
    engine = migrated_database
    first, second = new_target(engine), new_target(engine)
    package = make_zip(tmp_path / "case.zip", case_data())
    result = import_case(engine, package, first, tmp_path / "storage")
    retained = tmp_path / "storage" / "case-packages" / (result.package_sha256 + ".zip")
    assert retained.read_bytes() == package.read_bytes()
    assert import_case(engine, package, first, tmp_path / "storage").duplicate
    assert not import_case(engine, package, second, tmp_path / "storage").duplicate
    assert count(engine, db.evidence, first) == count(engine, db.evidence, second) == 1
    assert count(engine, db.findings, first) == 0
    assert count(engine, db.audits, first) == 1
    with engine.connect() as conn:
        row = conn.execute(sa.select(db.evidence).where(db.evidence.c.case_id == first)).mappings().one()
        foreign = conn.scalar(sa.select(db.participants.c.id).where(db.participants.c.case_id == second))
        foreign_evidence = conn.scalar(sa.select(db.evidence.c.id).where(db.evidence.c.case_id == second))
    with pytest.raises(sa.exc.IntegrityError), engine.begin() as conn:
        conn.execute(db.evidence_participants.insert().values(
            case_id=first, evidence_id=row["id"], participant_id=foreign, position=1,
        ))
    with pytest.raises(sa.exc.DBAPIError, match="append-only"), engine.begin() as conn:
        conn.execute(db.evidence.update().where(db.evidence.c.id == row["id"]).values(case_id=second))
    with pytest.raises(sa.exc.DBAPIError, match="append-only"), engine.begin() as conn:
        conn.execute(db.evidence.delete().where(db.evidence.c.id == row["id"]))
    with pytest.raises(sa.exc.IntegrityError), engine.begin() as conn:
        conn.execute(db.evidence_relationships.insert().values(
            case_id=first, source_id=row["id"], target_id=foreign_evidence, kind="correspondence",
        ))
    with pytest.raises(sa.exc.IntegrityError), engine.begin() as conn:
        finding = conn.scalar(db.findings.insert().values(
            case_id=first, title="Reference check", description="Pending review",
        ).returning(db.findings.c.id))
        conn.execute(db.finding_evidence.insert().values(
            case_id=first, finding_id=finding, evidence_id=foreign_evidence,
        ))
    # Fixed vectors exercise storage and cosine distance without running a model.
    vector = [1.0] + [0.0] * 1023
    with engine.begin() as conn:
        conn.execute(db.embeddings.insert(), [
            {"case_id": first, "evidence_id": row["id"], "model_version": version, "embedding": vector}
            for version in ("check-1", "check-2")
        ])
        distances = list(conn.scalars(sa.select(db.embeddings.c.embedding.cosine_distance(vector))
                                      .where(db.embeddings.c.evidence_id == row["id"])))
        assert distances == [0.0, 0.0]
    with pytest.raises(sa.exc.DBAPIError), engine.begin() as conn:
        conn.execute(db.embeddings.insert().values(
            case_id=first, evidence_id=row["id"], model_version="wrong-width", embedding=[1.0, 0.0],
        ))


@pytest.mark.integration
def test_case_rejected_and_rollback(migrated_database, tmp_path):
    engine = migrated_database
    target = new_target(engine)
    storage = tmp_path / "storage"
    invalid = case_data()
    invalid["evidence"][0]["caseId"] = "ANOTHER-CASE"
    with pytest.raises(DatasetError, match="Unknown case"):
        import_case(engine, make_zip(tmp_path / "foreign.zip", invalid), target, storage)
    with pytest.raises(DatasetError, match="SHA-256 mismatch"):
        import_case(engine, make_zip(tmp_path / "bad-checksum.zip", case_data(), checksum_override="0" * 64),
                    target, storage)
    with pytest.raises(DatasetError, match="Unexpected case ZIP contents"):
        import_case(engine, make_zip(tmp_path / "users.zip", case_data(), extra="users.json"), target, storage)
    # A duplicate source record has a distinct external evidence ID. PostgreSQL
    # detects it after participant, device and upload rows have been inserted.
    collision = case_data()
    collision["evidence"].append({**collision["evidence"][0], "id": "EV-2"})
    with pytest.raises(sa.exc.IntegrityError):
        import_case(engine, make_zip(tmp_path / "colliding.zip", collision), target, storage)
    for table in (db.participants, db.devices, db.uploads, db.evidence, db.audits):
        assert count(engine, table, target) == 0
    assert not list(storage.glob("case-packages/*.zip"))
