"""Tables added by revision 0002."""
import sqlalchemy as sa

from app.models.schema_v1 import C, TS, UUID, created, json_column, metadata, pk, scoped_table

credentials = sa.Table(
    "user_credentials", metadata, C("user_id", UUID, sa.ForeignKey("users.id"), primary_key=True),
    C("password_hash", sa.Text, nullable=False),
)
tokens = sa.Table(
    "auth_sessions", metadata, pk(), C("user_id", UUID, sa.ForeignKey("users.id"), nullable=False, index=True),
    C("refresh_id", UUID, nullable=False), C("expires_at", TS, nullable=False), C("revoked_at", TS), created(),
)
security_events = sa.Table(
    "security_audit_logs", metadata, pk(), C("actor_id", UUID, sa.ForeignKey("users.id")),
    C("action", sa.Text, nullable=False), json_column("details"), created(),
)
upload_attempts = scoped_table(
    "upload_attempts", C("actor_id", UUID, sa.ForeignKey("users.id"), nullable=False),
    C("filename", sa.Text, nullable=False), C("sha256", sa.String(64)),
    C("status", sa.Text, nullable=False), json_column("summary"), created(),
    sa.CheckConstraint("status IN ('Processing', 'Completed', 'Duplicate', 'Failed')", name="upload_attempt_status"),
)
API_TABLES = (credentials, tokens, security_events, upload_attempts)
