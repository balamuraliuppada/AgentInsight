"""Initialize the forensic database and pgvector."""
from alembic import op
from sqlalchemy.schema import CreateIndex, CreateTable, DropTable

from app.models.schema_v1 import metadata
from app.models.api import API_TABLES

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    for table in metadata.sorted_tables:
        if table in API_TABLES:
            continue
        op.execute(CreateTable(table))
        for index in sorted(table.indexes, key=lambda ix: ix.name):
            op.execute(CreateIndex(index))
    op.execute("INSERT INTO roles (name) VALUES ('Administrator'), ('Investigator'), ('Reviewer')")
    op.execute("""
        CREATE FUNCTION agentinsight_protect_forensic_rows() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'Forensic rows are append-only' USING ERRCODE = '55000';
        END;
        $$
    """)
    for table in ("evidence_records", "evidence_participants", "audit_logs"):
        op.execute(f"""
            CREATE TRIGGER protect_forensic_rows BEFORE UPDATE OR DELETE ON {table}
            FOR EACH ROW EXECUTE FUNCTION agentinsight_protect_forensic_rows()
        """)
    op.execute("""
        CREATE FUNCTION agentinsight_check_import_scope() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM dataset_imports
                           WHERE id = NEW.import_id AND target_case_id IS NOT DISTINCT FROM NEW.target_case_id)
            THEN
                RAISE EXCEPTION 'Import case scope mismatch' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
        END;
        $$
    """)
    op.execute("""
        CREATE TRIGGER check_import_scope BEFORE INSERT OR UPDATE ON dataset_import_cases
        FOR EACH ROW EXECUTE FUNCTION agentinsight_check_import_scope()
    """)


def downgrade():
    for table in reversed(metadata.sorted_tables):
        if table in API_TABLES:
            continue
        op.execute(DropTable(table))
    op.execute("DROP FUNCTION agentinsight_check_import_scope()")
    op.execute("DROP FUNCTION agentinsight_protect_forensic_rows()")
    # Leave the extension available for other schemas.
