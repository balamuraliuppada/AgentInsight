"""Optionally provision the first administrator during container startup."""
import os

import sqlalchemy as sa

from app.db.session import database_engine
from app.models.schema_v1 import users
from app.repositories import audit
from app.services.authentication import create_account


def main():
    email = os.getenv("INITIAL_ADMIN_EMAIL", "").strip()
    password = os.getenv("INITIAL_ADMIN_PASSWORD", "")
    if not (email or password):
        return
    engine = database_engine()
    try:
        with engine.begin() as conn:
            conn.execute(sa.text("SELECT pg_advisory_xact_lock(1170517501)"))
            if conn.scalar(sa.select(users.c.id).where(users.c.role == "Administrator").limit(1)):
                return
            if not email or len(password) < 12:
                raise SystemExit("Configure INITIAL_ADMIN_EMAIL and an INITIAL_ADMIN_PASSWORD of at least 12 characters")
            name = os.getenv("INITIAL_ADMIN_NAME", "").strip() or "Administrator"
            account = create_account(conn, email, name, "Administrator", password)
            audit(conn, "administrator_created", account["id"])
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
