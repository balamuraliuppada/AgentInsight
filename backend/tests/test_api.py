import hashlib
import json
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
import sqlalchemy as sa

from app.core.api_config import ApiSettings
from app.main import create_app
from app.models import schema_v1 as db
from app.services.authentication import create_account, issue, now
from test_imports import case_data, make_zip

PASSWORD = "local-verification-password"
EXPORTS = Path(__file__).resolve().parents[2] / "datasets" / "generated-dataset"
pytestmark = pytest.mark.integration


@pytest.fixture
def api(migrated_database, tmp_path):
    settings = ApiSettings(JWT_SECRET=uuid4().hex + uuid4().hex, AGENTINSIGHT_STORAGE_DIR=tmp_path)
    app = create_app(settings, migrated_database)
    with migrated_database.begin() as conn:
        admin = create_account(conn, uuid4().hex + "@example.org", "Admin", "Administrator", PASSWORD)
    with TestClient(app) as client:
        yield client, admin, migrated_database, settings


def login(client, email):
    result = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert result.status_code == 200, result.text
    return result.json()


def headers(credentials):
    return {"Authorization": "Bearer " + credentials["access_token"]}


def test_health_and_token_lifecycle(api):
    client, admin, _, settings = api
    assert client.get("/api/v1/health").json() == {"status": "ok"}
    assert client.get("/api/v1/ready").json()["migration"] == "0002"
    assert client.get("/openapi.json").status_code == 200
    assert client.get("/api/v1/auth/me", headers={"Authorization": "Bearer demo-token"}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"email": "admin@agentinsight.demo", "password": PASSWORD}).status_code == 401
    session = login(client, admin["email"])
    assert client.get("/api/v1/auth/me", headers=headers(session)).json()["email"] == admin["email"]
    expired = issue(settings, admin, uuid4(), uuid4(), now() - timedelta(seconds=1))
    assert client.get("/api/v1/auth/me", headers=headers(expired)).status_code == 401
    refresh = {"refresh_token": session["refresh_token"]}
    fresh = client.post("/api/v1/auth/refresh", json=refresh)
    assert fresh.status_code == 200
    assert client.post("/api/v1/auth/refresh", json=refresh).status_code == 401
    assert client.get("/api/v1/auth/me", headers=headers(fresh.json())).status_code == 401
    session = login(client, admin["email"])
    assert client.post("/api/v1/auth/logout", headers=headers(session)).status_code == 204
    assert client.get("/api/v1/auth/me", headers=headers(session)).status_code == 401


def test_case_upload_review_and_scope(api, tmp_path):
    client, admin, engine, settings = api
    root = headers(login(client, admin["email"]))
    created_users = {}
    for role in ("Investigator", "Reviewer"):
        email = uuid4().hex + "@example.org"
        user = client.post("/api/v1/users", headers=root, json={
            "email": email, "password": PASSWORD, "name": role, "role": role,
        })
        assert user.status_code == 201
        created_users[role] = (user.json()["id"], headers(login(client, email)))
    investigator_id, investigator = created_users["Investigator"]
    reviewer_id, reviewer = created_users["Reviewer"]
    new_case = client.post("/api/v1/cases", headers=investigator, json={"title": "Investigation"})
    assert new_case.status_code == 201
    prefix = "/api/v1/cases/" + new_case.json()["id"]
    assert client.get(prefix, headers=reviewer).status_code == 404
    assert client.post("/api/v1/cases", headers=reviewer, json={"title": "Denied"}).status_code == 403
    assert client.put(prefix + "/assignments/" + reviewer_id, headers=root, json={"role": "Reviewer"}).status_code == 204
    assert client.get(prefix, headers=reviewer).status_code == 200

    def send(path, auth=investigator, checksum=None):
        raw = path.read_bytes()
        return client.post(prefix + "/uploads", headers={**auth,
            "X-Content-SHA256": checksum or hashlib.sha256(raw).hexdigest()},
            files={"file": (path.name, raw, "application/zip")})

    package = make_zip(tmp_path / "case.zip", case_data())
    assert send(package, reviewer).status_code == 403
    assert send(package, checksum="0" * 64).status_code == 422
    collision = case_data()
    collision["evidence"].append({**collision["evidence"][0], "id": "EV-2"})
    assert send(make_zip(tmp_path / "collision.zip", collision)).status_code == 409
    assert client.get(prefix + "/evidence", headers=investigator).json()["total"] == 0
    response = send(package)
    assert response.status_code == 201, response.text
    retained = settings.storage_path / "case-packages" / (response.json()["retained_sha256"] + ".zip")
    assert retained.read_bytes() == package.read_bytes()
    assert send(package).json()["status"] == "Duplicate"
    query = client.get(prefix + "/evidence", headers=reviewer, params={"q": "notes", "category": "SMS", "limit": 1})
    assert query.status_code == 200, query.text
    assert query.json()["total"] == 1
    assert client.get(prefix + "/evidence?offset=1", headers=reviewer).json()["items"] == []
    record = query.json()["items"][0]["id"]
    assert client.get(prefix + "/evidence/" + record, headers=reviewer).json()["participants"]
    assert client.patch(prefix + "/evidence/" + record, headers=investigator, json={"content": "changed"}).status_code == 405
    assert client.get(prefix + "/timeline", headers=reviewer).json()["total"] == 1
    assert client.get(prefix + "/locations", headers=reviewer).json()["total"] == 0
    assert client.get(prefix + "/statistics", headers=reviewer).json()["evidence_records"] == 1
    draft = client.post(prefix + "/findings", headers=investigator, json={
        "title": "Notes", "description": "Reference to notes", "evidence_ids": [record],
    })
    assert draft.status_code == 201, draft.text
    path = prefix + "/findings/" + draft.json()["id"]
    assert client.post(path + "/submit", headers=investigator).status_code == 200
    assert client.post(path + "/review", headers=investigator, json={"decision": "approve"}).status_code == 403
    assert client.post(path + "/review", headers=reviewer, json={"decision": "approve"}).status_code == 200
    report = client.post(prefix + "/reports", headers=investigator, json={"title": "Case report"})
    assert report.status_code == 201, report.text
    assert report.json()["document"]["verified_findings"][0]["evidence"][0]["id"] == record
    assert client.get("/api/v1/dashboard", headers=reviewer).json()["evidence_records"] == 1
    actions = {item["action"] for item in client.get("/api/v1/audits", headers=reviewer).json()["items"]}
    assert {"finding_reviewed", "evidence_viewed", "upload_completed", "report_generated"} <= actions
    assert client.patch("/api/v1/users/" + investigator_id, headers=root, json={"active": False}).status_code == 200
    assert client.get(prefix, headers=investigator).status_code == 401
    assert client.post(prefix + "/archive", headers=root).status_code == 200


def test_existing_case_archive_via_multipart(api):
    path = EXPORTS / "case-review" / "CASE-001-Financial-Fraud.zip"
    if not path.is_file():
        pytest.skip("Local Phase 3 small case archive absent")
    client, admin, _, _ = api
    auth = headers(login(client, admin["email"]))
    case = client.post("/api/v1/cases", headers=auth, json={"title": "Existing archive check"}).json()
    response = client.post("/api/v1/cases/" + case["id"] + "/uploads", headers=auth,
                           files={"file": (path.name, path.read_bytes(), "application/zip")})
    assert response.status_code == 201, response.text
    assert response.json()["evidence_count"] == 100


@pytest.mark.parametrize("format_", ["json", "xml", "csv", "jsonl"])
def test_standalone_upload_formats(api, format_):
    client, admin, _, _ = api
    auth = headers(login(client, admin["email"]))
    case_id = client.post("/api/v1/cases", headers=auth, json={"title": "Standalone " + format_}).json()["id"]
    directory = EXPORTS / "case-review" / "CASE-001-Financial-Fraud"
    if format_ == "jsonl":
        rows = [{"table": "dataset", "record": {"schemaVersion": 1, "synthetic": True}}]
        rows += [{"table": key, "record": row} for key, values in case_data().items() for row in values]
        files = [("file", ("case.jsonl", "\n".join(map(json.dumps, rows)).encode()))]
    else:
        if not directory.is_dir():
            pytest.skip("Local Phase 3 standalone case exports absent")
        primary = {"json": "extraction-report.json", "xml": "forensic-report.xml", "csv": "evidence.csv"}[format_]
        files = [("file", (primary, (directory / primary).read_bytes()))]
        if format_ == "csv":
            sidecars = {name: (directory / name).read_bytes()
                        for name in ("case.csv", "participants.csv", "devices.csv")}
            manifest_path = directory / "manifest.json"
            if manifest_path.exists():
                manifest = manifest_path.read_bytes()
            else:
                # An earlier local export omitted the standalone checksum sidecar.
                metadata = json.loads((directory / "extraction-report.json").read_bytes())["manifest"]
                metadata["sha256"] = {name: hashlib.sha256(raw).hexdigest()
                                      for name, raw in {**sidecars, primary: files[0][1][1]}.items()}
                manifest = json.dumps(metadata).encode()
            files += [("files", (name, raw)) for name, raw in {**sidecars, "manifest.json": manifest}.items()]
    response = client.post(f"/api/v1/cases/{case_id}/uploads", headers=auth, files=files)
    assert response.status_code == 201, response.text
    assert response.json()["evidence_count"] == (1 if format_ == "jsonl" else 100)
