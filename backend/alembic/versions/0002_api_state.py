"""Add authentication, audit and upload state."""
from alembic import op
from sqlalchemy.schema import CreateIndex, CreateTable, DropTable
from app.models.api import API_TABLES

revision = "0002"
down_revision = "0001"


def upgrade():
    for table in API_TABLES:
        op.execute(CreateTable(table))
        for index in table.indexes:
            op.execute(CreateIndex(index))
    op.execute("""
        CREATE TRIGGER protect_security_audit BEFORE UPDATE OR DELETE ON security_audit_logs
        FOR EACH ROW EXECUTE FUNCTION agentinsight_protect_forensic_rows()
    """)


def downgrade():
    for table in reversed(API_TABLES):
        op.execute(DropTable(table))
