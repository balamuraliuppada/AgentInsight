from datetime import timedelta
from uuid import uuid4

import sqlalchemy as sa
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.api.dependencies import Conn, User
from app.api.schemas import Login, Refresh
from app.models import schema_v1 as db
from app.models.api import tokens
from app.repositories import audit
from app.services.authentication import decode, issue, now, session_user, verify_password

router = APIRouter(prefix="/auth", tags=["authentication"])


@router.post("/login")
def login(body: Login, conn: Conn, request: Request):
    user = verify_password(conn, body.email, body.password)
    if not user:
        audit(conn, "login_rejected")
        return JSONResponse({"detail": "Invalid credentials"}, status_code=401)
    settings = request.app.state.settings
    refresh_id = uuid4()
    expiry = now() + timedelta(days=settings.refresh_days)
    session_id = conn.scalar(tokens.insert().values(user_id=user["id"], refresh_id=refresh_id,
                                                    expires_at=expiry).returning(tokens.c.id))
    audit(conn, "login", user["id"])
    return issue(settings, user, session_id, refresh_id, expiry)


@router.post("/refresh")
def refresh(body: Refresh, conn: Conn, request: Request):
    settings = request.app.state.settings
    user_id, session_id, refresh_id = decode(body.refresh_token, "refresh", settings)
    row = session_user(conn, user_id, session_id, lock=True)
    if row["refresh_id"] != refresh_id:
        conn.execute(tokens.update().where(tokens.c.id == session_id).values(revoked_at=now()))
        audit(conn, "refresh_replayed", user_id)
        return JSONResponse({"detail": "Refresh token already used"}, status_code=401)
    replacement = uuid4()
    conn.execute(tokens.update().where(tokens.c.id == session_id).values(refresh_id=replacement))
    return issue(settings, {key: row[key] for key in db.users.c.keys()}, session_id, replacement, row["expires_at"])


@router.post("/logout", status_code=204)
def logout(conn: Conn, user: User):
    conn.execute(tokens.update().where(tokens.c.id == user["session_id"]).values(revoked_at=now()))
    audit(conn, "logout", user["id"])


@router.get("/me")
def me(user: User):
    return {key: user[key] for key in db.users.c.keys()}
