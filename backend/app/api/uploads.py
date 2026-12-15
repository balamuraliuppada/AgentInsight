import csv
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated
from uuid import UUID
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from defusedxml.common import DefusedXmlException
from fastapi import APIRouter, File, Header, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
import ijson
import sqlalchemy as sa

from app.api.dependencies import Conn, Page, User
from app.models.api import upload_attempts
from app.repositories import audit, found, page, require_case
from app.services.authentication import session_user
from app.services.case_upload import ingest, retain_csv_bundle
from app.services.dataset_import.formats import DatasetError

router = APIRouter(prefix="/cases/{case_id}", tags=["uploads"])


@router.get("/uploads")
def uploads(case_id: UUID, conn: Conn, user: User, pagination: Page):
    require_case(conn, user, case_id)
    return page(conn, sa.select(upload_attempts).where(upload_attempts.c.case_id == case_id)
                .order_by(upload_attempts.c.created_at.desc(), upload_attempts.c.id), pagination)


@router.get("/uploads/{upload_id}")
def upload_status(case_id: UUID, upload_id: UUID, conn: Conn, user: User):
    require_case(conn, user, case_id)
    return found(conn, upload_attempts, upload_id, case_id)


@router.post("/uploads", status_code=201)
def upload(case_id: UUID, request: Request, conn: Conn, user: User,
           file: Annotated[UploadFile, File()],
           files: Annotated[list[UploadFile] | None, File()] = None,
           sha256: Annotated[str | None, Header(alias="X-Content-SHA256")] = None):
    if require_case(conn, user, case_id, ("Investigator",))["status"] == "Archived":
        raise HTTPException(409, "Case is archived")
    engine = request.app.state.engine
    settings = request.app.state.settings
    name = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1][:255]
    suffix = Path(name).suffix.lower()
    if suffix not in {".zip", ".json", ".jsonl", ".csv", ".xml"}:
        raise HTTPException(415, "Unsupported extraction format")
    with engine.begin() as transaction:
        attempt = transaction.scalar(upload_attempts.insert().values(
            case_id=case_id, actor_id=user["id"], filename=name, status="Processing",
        ).returning(upload_attempts.c.id))

    def authorize(transaction):
        actor = session_user(transaction, user["id"], user["session_id"], lock=True)
        if require_case(transaction, actor, case_id, ("Investigator",))["status"] == "Archived":
            raise HTTPException(409, "Case is archived")

    status, status_code, computed = "Failed", 422, None
    summary = {}
    with TemporaryDirectory(prefix="agentinsight-upload-") as directory:
        root = Path(directory)
        used = 0

        def save(part, destination):
            nonlocal used
            hash_ = hashlib.sha256()
            with destination.open("xb") as output:
                while chunk := part.file.read(1024 * 1024):
                    used += len(chunk)
                    if used > settings.max_upload_bytes:
                        raise HTTPException(413, "Upload exceeds size limit")
                    hash_.update(chunk)
                    output.write(chunk)
            return hash_.hexdigest()

        try:
            path = root / ("evidence.csv" if suffix == ".csv" else "report" + suffix)
            computed = save(file, path)
            if sha256 is not None and sha256.lower() != computed:
                raise DatasetError("Upload checksum mismatch")
            if suffix == ".csv":
                names = {"case.csv", "participants.csv", "devices.csv", "manifest.json"}
                if name != "evidence.csv" or len(files or []) != len(names) or {part.filename for part in files or []} != names:
                    raise DatasetError("CSV requires evidence.csv and the four standalone report sidecars")
                for part in files or []:
                    save(part, root / part.filename)
                path = retain_csv_bundle(root)
            elif files:
                raise DatasetError("Sidecars are supported only for CSV")
            result = ingest(engine, path, case_id, settings.storage_path, authorize=authorize,
                            actor=user["id"], csv_directory=root if suffix == ".csv" else None)
            status, status_code = ("Duplicate", 200) if result.duplicate else ("Completed", 201)
            summary = {"import_id": str(result.import_id), "evidence_count": result.evidence,
                       "retained_sha256": result.package_sha256}
        except HTTPException as error:
            summary, status_code = {"error": error.detail}, error.status_code
        except (ValueError, TypeError, KeyError, AttributeError, BadZipFile, ParseError,
                csv.Error, ijson.JSONError, DefusedXmlException):
            summary = {"error": "Invalid extraction, manifest, checksum or case references"}
        except sa.exc.IntegrityError:
            summary, status_code = {"error": "Evidence conflicts with records in the selected case"}, 409
        except (OSError, sa.exc.SQLAlchemyError):
            summary, status_code = {"error": "Import could not be completed"}, 503
    with engine.begin() as transaction:
        transaction.execute(upload_attempts.update().where(upload_attempts.c.id == attempt)
                            .values(status=status, summary=summary, sha256=computed))
        audit(transaction, "upload_" + status.lower(), user["id"], case_id, upload_id=str(attempt))
    result = {"id": str(attempt), "status": status, "sha256": computed, **summary}
    if status == "Failed":
        return JSONResponse({"detail": result}, status_code=status_code)
    return JSONResponse(result, status_code=status_code)
