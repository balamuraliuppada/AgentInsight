import sqlalchemy as sa
from fastapi import HTTPException

from app.models import schema_v1 as db
from app.models.api import security_events


def audit(conn, action, actor=None, case_id=None, **details):
    table = db.audits if case_id else security_events
    fields = {"case_id": case_id} if case_id else {}
    conn.execute(table.insert().values(action=action, actor_id=actor, details=details, **fields))


def accessible(user):
    if user["role"] == "Administrator":
        return sa.select(db.cases.c.id)
    return sa.select(db.case_assignments.c.case_id).where(
        db.case_assignments.c.user_id == user["id"],
        db.case_assignments.c.role == user["role"],
    )


def require_case(conn, user, case_id, roles=(), *, lock=False):
    stmt = sa.select(db.cases).where(db.cases.c.id == case_id, db.cases.c.id.in_(accessible(user)))
    row = conn.execute(stmt.with_for_update() if lock else stmt).mappings().first()
    if not row:
        raise HTTPException(404, "Case not found")
    if roles and user["role"] not in ("Administrator", *roles):
        raise HTTPException(403, "Role does not permit this action")
    return dict(row)


def found(conn, table, key, case_id=None, *, lock=False):
    stmt = sa.select(table).where(table.c.id == key)
    if case_id is not None:
        stmt = stmt.where(table.c.case_id == case_id)
    row = conn.execute(stmt.with_for_update() if lock else stmt).mappings().first()
    if row is None:
        raise HTTPException(404, "Record not found")
    return dict(row)


def page(conn, stmt, pagination):
    limit, offset = pagination
    count = conn.scalar(sa.select(sa.func.count()).select_from(stmt.order_by(None).subquery()))
    rows = conn.execute(stmt.limit(limit).offset(offset)).mappings()
    return {"items": [dict(row) for row in rows], "total": count, "limit": limit, "offset": offset}


def stats(conn, case_ids):
    result = {}
    for table in (db.cases, db.evidence, db.devices, db.participants, db.findings):
        column = table.c.id if table is db.cases else table.c.case_id
        result[table.name] = conn.scalar(sa.select(sa.func.count()).select_from(table).where(column.in_(case_ids)))
    for name, table, group, scope in (
        ("evidence_types", db.evidence, db.evidence.c.category, db.evidence.c.case_id),
        ("case_statuses", db.cases, db.cases.c.status, db.cases.c.id),
    ):
        result[name] = dict(conn.execute(sa.select(group, sa.func.count()).select_from(table)
                                         .where(scope.in_(case_ids)).group_by(group)).all())
    result["recent_activities"] = [dict(row) for row in conn.execute(sa.select(db.audits)
        .where(db.audits.c.case_id.in_(case_ids)).order_by(db.audits.c.created_at.desc(), db.audits.c.id).limit(10)).mappings()]
    return result
