from uuid import UUID

import sqlalchemy as sa
from fastapi import APIRouter, HTTPException
from sqlalchemy.dialects.postgresql import insert

from app.api.dependencies import Admin, Conn, Page, User
from app.api.schemas import Assignment, CaseCreate, CaseUpdate, UserCreate, UserUpdate
from app.models import schema_v1 as db
from app.models.api import security_events, tokens
from app.repositories import accessible, audit, found, page, require_case, stats
from app.services.authentication import create_account, now

router = APIRouter(tags=["cases and accounts"])


@router.get("/dashboard")
def dashboard(conn: Conn, user: User):
    return stats(conn, accessible(user))


@router.get("/cases")
def cases(conn: Conn, user: User, pagination: Page):
    return page(conn, sa.select(db.cases).where(db.cases.c.id.in_(accessible(user)))
                .order_by(db.cases.c.created_at.desc(), db.cases.c.id), pagination)


@router.post("/cases", status_code=201)
def create(body: CaseCreate, conn: Conn, user: User):
    if user["role"] == "Reviewer":
        raise HTTPException(403, "Investigators or administrators may create cases")
    row = conn.execute(db.cases.insert().values(**body.model_dump(), source_namespace="manual")
                       .returning(db.cases)).mappings().one()
    if user["role"] == "Investigator":
        conn.execute(db.case_assignments.insert().values(case_id=row["id"], user_id=user["id"], role="Investigator"))
    audit(conn, "case_created", user["id"], row["id"])
    return dict(row)


@router.get("/cases/{case_id}")
def case(case_id: UUID, conn: Conn, user: User):
    return require_case(conn, user, case_id)


@router.patch("/cases/{case_id}")
def update_case(case_id: UUID, body: CaseUpdate, conn: Conn, user: User):
    current = require_case(conn, user, case_id, ("Investigator",), lock=True)
    if current["status"] == "Archived":
        raise HTTPException(409, "Case is archived")
    changes = body.model_dump(exclude_none=True)
    if changes.get("status") == "Archived" and user["role"] != "Administrator":
        raise HTTPException(403, "Administrator required to archive a case")
    if not changes:
        return current
    row = conn.execute(db.cases.update().where(db.cases.c.id == case_id).values(**changes)
                       .returning(db.cases)).mappings().one()
    audit(conn, "case_archived" if changes.get("status") == "Archived" else "case_updated",
          user["id"], case_id, fields=list(changes))
    return dict(row)


@router.post("/cases/{case_id}/archive")
def archive(case_id: UUID, conn: Conn, user: Admin):
    return update_case(case_id, CaseUpdate(status="Archived"), conn, user)


@router.get("/cases/{case_id}/statistics")
def case_statistics(case_id: UUID, conn: Conn, user: User):
    require_case(conn, user, case_id)
    return stats(conn, sa.select(db.cases.c.id).where(db.cases.c.id == case_id))


@router.get("/cases/{case_id}/assignments")
def assignments(case_id: UUID, conn: Conn, user: User, pagination: Page):
    require_case(conn, user, case_id)
    return page(conn, sa.select(db.case_assignments).where(db.case_assignments.c.case_id == case_id)
                .order_by(db.case_assignments.c.user_id), pagination)


@router.put("/cases/{case_id}/assignments/{account_id}", status_code=204)
def assign(case_id: UUID, account_id: UUID, body: Assignment, conn: Conn, user: Admin):
    require_case(conn, user, case_id, lock=True)
    account = found(conn, db.users, account_id, lock=True)
    if not account["active"] or account["role"] != body.role:
        raise HTTPException(422, "Assignment must match an active account's role")
    conn.execute(insert(db.case_assignments).values(case_id=case_id, user_id=account_id, role=body.role)
                 .on_conflict_do_update(index_elements=["case_id", "user_id"], set_={"role": body.role}))
    audit(conn, "case_assignment_changed", user["id"], case_id, account_id=str(account_id), role=body.role)


@router.delete("/cases/{case_id}/assignments/{account_id}", status_code=204)
def unassign(case_id: UUID, account_id: UUID, conn: Conn, user: Admin):
    require_case(conn, user, case_id, lock=True)
    conn.execute(db.case_assignments.delete().where(db.case_assignments.c.case_id == case_id,
                                                   db.case_assignments.c.user_id == account_id))
    audit(conn, "case_assignment_removed", user["id"], case_id, account_id=str(account_id))


@router.get("/users")
def users(conn: Conn, user: Admin, pagination: Page):
    return page(conn, sa.select(db.users).order_by(db.users.c.id), pagination)


@router.get("/users/{account_id}")
def user_details(account_id: UUID, conn: Conn, user: Admin):
    return found(conn, db.users, account_id)


@router.post("/users", status_code=201)
def add_user(body: UserCreate, conn: Conn, user: Admin):
    account = create_account(conn, body.email, body.name, body.role, body.password)
    audit(conn, "user_created", user["id"], account_id=str(account["id"]), role=body.role)
    return account


@router.patch("/users/{account_id}")
def edit_user(account_id: UUID, body: UserUpdate, conn: Conn, user: Admin):
    current = found(conn, db.users, account_id, lock=True)
    changes = body.model_dump(exclude_none=True)
    if not changes:
        return current
    if account_id == user["id"] and (changes.get("active") is False or changes.get("role", "Administrator") != "Administrator"):
        raise HTTPException(409, "An administrator cannot remove their own access")
    if "role" in changes and changes["role"] != current["role"]:
        conn.execute(db.case_assignments.delete().where(db.case_assignments.c.user_id == account_id))
    if "role" in changes or changes.get("active") is False:
        conn.execute(tokens.update().where(tokens.c.user_id == account_id, tokens.c.revoked_at.is_(None))
                     .values(revoked_at=now()))
    row = conn.execute(db.users.update().where(db.users.c.id == account_id).values(**changes)
                       .returning(db.users)).mappings().one()
    audit(conn, "user_updated", user["id"], account_id=str(account_id), fields=list(changes))
    return dict(row)


@router.get("/audits")
def audit_list(conn: Conn, user: User, pagination: Page, case_id: UUID | None = None):
    stmt = sa.select(db.audits).where(db.audits.c.case_id.in_(accessible(user)))
    if case_id:
        require_case(conn, user, case_id)
        stmt = stmt.where(db.audits.c.case_id == case_id)
    return page(conn, stmt.order_by(db.audits.c.created_at.desc(), db.audits.c.id), pagination)


@router.get("/audits/security")
def security_audits(conn: Conn, user: Admin, pagination: Page):
    return page(conn, sa.select(security_events).order_by(security_events.c.created_at.desc(), security_events.c.id), pagination)
