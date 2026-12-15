from uuid import UUID

from fastapi import APIRouter, HTTPException
import sqlalchemy as sa

from app.api.dependencies import Conn, Page, User
from app.api.schemas import FindingCreate, FindingUpdate, ReportCreate, Review
from app.models import schema_v1 as db
from app.repositories import audit, found, page, require_case

router = APIRouter(prefix="/cases/{case_id}", tags=["findings and reports"])


def mutable_case(conn, user, case_id, roles):
    if require_case(conn, user, case_id, roles, lock=True)["status"] == "Archived":
        raise HTTPException(409, "Case is archived")


def replace_links(conn, case_id, finding_id, refs):
    ids = set(refs)
    if ids != set(conn.scalars(sa.select(db.evidence.c.id).where(db.evidence.c.case_id == case_id,
                                                                  db.evidence.c.id.in_(ids)))):
        raise HTTPException(422, "All supporting evidence must belong to this case")
    conn.execute(db.finding_evidence.delete().where(db.finding_evidence.c.case_id == case_id,
                                                     db.finding_evidence.c.finding_id == finding_id))
    if ids:
        conn.execute(db.finding_evidence.insert(), [{"case_id": case_id, "finding_id": finding_id, "evidence_id": key}
                                                     for key in sorted(ids)])


@router.get("/findings")
def findings(case_id: UUID, conn: Conn, user: User, pagination: Page):
    require_case(conn, user, case_id)
    return page(conn, sa.select(db.findings).where(db.findings.c.case_id == case_id)
                .order_by(db.findings.c.created_at.desc(), db.findings.c.id), pagination)


@router.get("/findings/{finding_id}")
def finding(case_id: UUID, finding_id: UUID, conn: Conn, user: User):
    require_case(conn, user, case_id)
    row = found(conn, db.findings, finding_id, case_id)
    links = db.finding_evidence.c
    row["evidence_ids"] = list(conn.scalars(sa.select(links.evidence_id).where(links.case_id == case_id,
                                                                              links.finding_id == finding_id)))
    return row


@router.post("/findings", status_code=201)
def create(case_id: UUID, body: FindingCreate, conn: Conn, user: User):
    mutable_case(conn, user, case_id, ("Investigator",))
    row = conn.execute(db.findings.insert().values(case_id=case_id, author_id=user["id"], status="Draft",
        title=body.title, description=body.description, notes=body.notes).returning(db.findings)).mappings().one()
    replace_links(conn, case_id, row["id"], body.evidence_ids)
    audit(conn, "finding_created", user["id"], case_id, finding_id=str(row["id"]))
    return finding(case_id, row["id"], conn, user)


@router.patch("/findings/{finding_id}")
def edit(case_id: UUID, finding_id: UUID, body: FindingUpdate, conn: Conn, user: User):
    mutable_case(conn, user, case_id, ("Investigator",))
    row = found(conn, db.findings, finding_id, case_id, lock=True)
    if row["status"] not in ("Draft", "Rejected"):
        raise HTTPException(409, "Only draft or rejected findings can be edited")
    conn.execute(db.findings.update().where(db.findings.c.id == finding_id).values(notes=body.notes, status="Draft"))
    if body.evidence_ids is not None:
        replace_links(conn, case_id, finding_id, body.evidence_ids)
    audit(conn, "finding_updated", user["id"], case_id, finding_id=str(finding_id))
    return finding(case_id, finding_id, conn, user)


@router.post("/findings/{finding_id}/submit")
def submit(case_id: UUID, finding_id: UUID, conn: Conn, user: User):
    mutable_case(conn, user, case_id, ("Investigator",))
    row = finding(case_id, finding_id, conn, user)
    if row["status"] != "Draft" or not row["evidence_ids"]:
        raise HTTPException(409, "Findings must be drafts with supporting evidence")
    conn.execute(db.findings.update().where(db.findings.c.id == finding_id).values(status="Pending Human Review"))
    audit(conn, "finding_submitted", user["id"], case_id, finding_id=str(finding_id))
    return finding(case_id, finding_id, conn, user)


@router.post("/findings/{finding_id}/review")
def review(case_id: UUID, finding_id: UUID, body: Review, conn: Conn, user: User):
    mutable_case(conn, user, case_id, ("Reviewer",))
    row = found(conn, db.findings, finding_id, case_id, lock=True)
    if row["status"] != "Pending Human Review" or row["author_id"] == user["id"]:
        raise HTTPException(409, "Only a pending finding from another author can be reviewed")
    status = "Investigator Verified" if body.decision == "approve" else "Rejected"
    conn.execute(db.findings.update().where(db.findings.c.id == finding_id).values(status=status))
    audit(conn, "finding_reviewed", user["id"], case_id, finding_id=str(finding_id),
          decision=body.decision, notes=body.notes)
    return finding(case_id, finding_id, conn, user)


@router.get("/reports")
def reports(case_id: UUID, conn: Conn, user: User, pagination: Page):
    require_case(conn, user, case_id)
    return page(conn, sa.select(db.reports).where(db.reports.c.case_id == case_id)
                .order_by(db.reports.c.created_at.desc(), db.reports.c.id), pagination)


@router.get("/reports/{report_id}")
def report(case_id: UUID, report_id: UUID, conn: Conn, user: User):
    require_case(conn, user, case_id)
    return found(conn, db.reports, report_id, case_id)


@router.post("/reports", status_code=201)
def generate(case_id: UUID, body: ReportCreate, conn: Conn, user: User):
    mutable_case(conn, user, case_id, ("Investigator",))
    verified = conn.execute(sa.select(db.findings).where(db.findings.c.case_id == case_id,
        db.findings.c.status == "Investigator Verified").order_by(db.findings.c.id)).mappings()
    document = {"case_id": str(case_id), "verified_findings": []}
    for row in verified:
        refs = conn.execute(sa.select(db.evidence.c.id, db.evidence.c.external_id,
            db.evidence.c.source_filename, db.evidence.c.original_record_id, db.evidence.c.record_sha256)
            .join(db.finding_evidence, db.finding_evidence.c.evidence_id == db.evidence.c.id)
            .where(db.finding_evidence.c.finding_id == row["id"], db.evidence.c.case_id == case_id)
            .order_by(db.evidence.c.id)).mappings()
        document["verified_findings"].append({"id": str(row["id"]), "title": row["title"],
            "description": row["description"], "evidence": [{**ref, "id": str(ref["id"])} for ref in refs]})
    result = conn.execute(db.reports.insert().values(case_id=case_id, author_id=user["id"],
        status="Generated", title=body.title, document=document).returning(db.reports)).mappings().one()
    audit(conn, "report_generated", user["id"], case_id, report_id=str(result["id"]))
    return dict(result)
