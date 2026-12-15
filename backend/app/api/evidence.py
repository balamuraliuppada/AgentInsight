from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request
import sqlalchemy as sa

from app.api.dependencies import Conn, Page, User
from app.api.schemas import EvidenceFilters
from app.models import schema_v1 as db
from app.repositories import audit, found, page, require_case

router = APIRouter(prefix="/cases/{case_id}", tags=["evidence and participants"])
Filters = Annotated[EvidenceFilters, Query()]
COMMUNICATION = ("Chat Messages", "SMS", "Call Logs", "Emails")


def evidence_page(case_id, conn, user, filters, pagination, *, action="evidence_listed", extra=()):
    require_case(conn, user, case_id)
    e = db.evidence.c
    stmt = sa.select(*(column for column in e if column.name != "search_document")).where(e.case_id == case_id, *extra)
    for key in ("category", "device_id", "application"):
        if (value := getattr(filters, key)) is not None:
            stmt = stmt.where(e[key] == value)
    if filters.participant_id:
        link = db.evidence_participants.c
        stmt = stmt.where(sa.exists(sa.select(1).where(link.evidence_id == e.id,
            link.case_id == case_id, link.participant_id == filters.participant_id)))
    for date, op in ((filters.start, e.recorded_at.__ge__), (filters.end, e.recorded_at.__le__)):
        if date is not None:
            if date.tzinfo is None:
                raise HTTPException(422, "Date filters must include a timezone")
            stmt = stmt.where(op(date))
    if filters.start and filters.end and filters.start > filters.end:
        raise HTTPException(422, "Start must be at or before end")
    if filters.q:
        stmt = stmt.where(e.search_document.op("@@")(sa.func.plainto_tsquery("simple", filters.q)))
    result = page(conn, stmt.order_by(e.recorded_at.asc() if filters.order == "asc" else e.recorded_at.desc(), e.id), pagination)
    audit(conn, action, user["id"], case_id, returned=len(result["items"]))
    return result


@router.get("/evidence")
def evidence(case_id: UUID, conn: Conn, user: User, filters: Filters):
    return evidence_page(case_id, conn, user, filters, (filters.limit, filters.offset))


@router.get("/evidence/{record_id}")
def detail(case_id: UUID, record_id: UUID, conn: Conn, user: User):
    require_case(conn, user, case_id)
    row = found(conn, db.evidence, record_id, case_id)
    row.pop("search_document", None)
    links = db.evidence_participants
    row["participants"] = [dict(item) for item in conn.execute(sa.select(db.participants)
        .join(links, links.c.participant_id == db.participants.c.id)
        .where(links.c.case_id == case_id, links.c.evidence_id == record_id)
        .order_by(links.c.position)).mappings()]
    audit(conn, "evidence_viewed", user["id"], case_id, evidence_id=str(record_id))
    return row


@router.get("/participants")
@router.get("/devices")
def identities(case_id: UUID, conn: Conn, user: User, pagination: Page, request: Request):
    require_case(conn, user, case_id)
    table = db.participants if request.url.path.endswith("/participants") else db.devices
    return page(conn, sa.select(table).where(table.c.case_id == case_id).order_by(table.c.id), pagination)


@router.get("/participants/{participant_id}")
def participant(case_id: UUID, participant_id: UUID, conn: Conn, user: User):
    require_case(conn, user, case_id)
    row = found(conn, db.participants, participant_id, case_id)
    link = db.evidence_participants.c
    row["evidence_count"] = conn.scalar(sa.select(sa.func.count(sa.distinct(link.evidence_id)))
                                         .where(link.case_id == case_id, link.participant_id == participant_id))
    return row


@router.get("/devices/{device_id}")
def device(case_id: UUID, device_id: UUID, conn: Conn, user: User):
    require_case(conn, user, case_id)
    row = found(conn, db.devices, device_id, case_id)
    row["evidence_count"] = conn.scalar(sa.select(sa.func.count()).select_from(db.evidence)
                                       .where(db.evidence.c.case_id == case_id, db.evidence.c.device_id == device_id))
    return row


@router.get("/participants/{participant_id}/communications")
def communications(case_id: UUID, participant_id: UUID, conn: Conn, user: User, pagination: Page):
    participant(case_id, participant_id, conn, user)
    return evidence_page(case_id, conn, user, EvidenceFilters(participant_id=participant_id), pagination,
                         extra=(db.evidence.c.category.in_(COMMUNICATION),))


@router.get("/relationships")
def relationships(case_id: UUID, conn: Conn, user: User, pagination: Page):
    require_case(conn, user, case_id)
    first, other = db.evidence_participants.alias("first"), db.evidence_participants.alias("other")
    stmt = sa.select(first.c.participant_id.label("source_id"), other.c.participant_id.label("target_id"),
                     sa.func.count(sa.distinct(first.c.evidence_id)).label("communication_count")).join(
        other, sa.and_(first.c.case_id == other.c.case_id, first.c.evidence_id == other.c.evidence_id,
                       first.c.participant_id < other.c.participant_id),
    ).join(db.evidence, db.evidence.c.id == first.c.evidence_id).where(
        first.c.case_id == case_id, db.evidence.c.category.in_(COMMUNICATION),
    ).group_by(first.c.participant_id, other.c.participant_id).order_by(first.c.participant_id, other.c.participant_id)
    return page(conn, stmt, pagination)


@router.get("/timeline")
def timeline(case_id: UUID, conn: Conn, user: User, filters: Filters):
    return evidence_page(case_id, conn, user, filters.model_copy(update={"order": "asc"}), (filters.limit, filters.offset))


@router.get("/locations")
def locations(case_id: UUID, conn: Conn, user: User, filters: Filters):
    return evidence_page(case_id, conn, user, filters.model_copy(update={"category": "Location Records"}),
                         (filters.limit, filters.offset))
