from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import jwt
import sqlalchemy as sa
from argon2 import PasswordHasher, Type
from argon2.exceptions import VerificationError
from fastapi import HTTPException

from app.models import schema_v1 as db
from app.models.api import credentials, tokens

passwords = PasswordHasher(type=Type.ID)
DUMMY = passwords.hash(uuid4().hex)
ISSUER = "agentinsight"


def now():
    return datetime.now(timezone.utc)


def unauthorized():
    return HTTPException(401, "Invalid or expired credentials", headers={"WWW-Authenticate": "Bearer"})


def canonical_email(value):
    email = value.strip().casefold()
    if email.count("@") != 1 or not all(email.split("@")) or any(c.isspace() for c in email) or email.endswith("@agentinsight.demo"):
        raise HTTPException(422, "A valid live account email is required")
    return email


def create_account(conn, email, name, role, password):
    email = canonical_email(email)
    if len(password) < 12 or len(password) > 1024:
        raise HTTPException(422, "Password must contain 12 to 1024 characters")
    row = conn.execute(db.users.insert().values(email=email, name=name, role=role).returning(db.users)).mappings().one()
    conn.execute(credentials.insert().values(user_id=row["id"], password_hash=passwords.hash(password)))
    return dict(row)


def verify_password(conn, email, password):
    row = conn.execute(sa.select(db.users, credentials.c.password_hash).join(
        credentials, credentials.c.user_id == db.users.c.id,
    ).where(db.users.c.email == email.strip().casefold()).with_for_update(of=db.users)).mappings().first()
    try:
        valid = passwords.verify(row["password_hash"] if row else DUMMY, password)
    except VerificationError:
        valid = False
    if not row or not valid or not row["active"]:
        return None
    return {key: value for key, value in row.items() if key != "password_hash"}


def issue(settings, user, session_id, refresh_id, expires_at):
    current = now()
    base = {"iss": ISSUER, "aud": ISSUER, "sub": str(user["id"]), "sid": str(session_id), "iat": current}
    secret = settings.jwt_secret.get_secret_value()

    def encode(kind, identifier, expires):
        return jwt.encode({**base, "kind": kind, "jti": str(identifier), "exp": expires}, secret, algorithm="HS256")

    return {"user": user, "token_type": "bearer",
            "access_token": encode("access", uuid4(), min(expires_at, current + timedelta(minutes=settings.access_minutes))),
            "refresh_token": encode("refresh", refresh_id, expires_at)}


def decode(value, kind, settings):
    try:
        claims = jwt.decode(value, settings.jwt_secret.get_secret_value(), algorithms=["HS256"],
                            audience=ISSUER, issuer=ISSUER,
                            options={"require": ["exp", "iat", "sub", "sid", "jti", "kind"]})
        if claims["kind"] != kind:
            raise ValueError
        return tuple(UUID(claims[key]) for key in ("sub", "sid", "jti"))
    except (jwt.InvalidTokenError, ValueError, TypeError):
        raise unauthorized() from None


def session_user(conn, user_id, session_id, *, lock=False):
    stmt = sa.select(db.users, tokens.c.refresh_id, tokens.c.expires_at).join(
        tokens, tokens.c.user_id == db.users.c.id,
    ).where(db.users.c.id == user_id, db.users.c.active, tokens.c.id == session_id,
            tokens.c.revoked_at.is_(None), tokens.c.expires_at > now())
    row = conn.execute(stmt.with_for_update(of=tokens) if lock else stmt).mappings().first()
    if row is None:
        raise unauthorized()
    return dict(row)


def authenticate(conn, value, settings):
    user_id, session_id, _ = decode(value, "access", settings)
    row = session_user(conn, user_id, session_id)
    return {**{key: row[key] for key in db.users.c.keys()}, "session_id": session_id}
