"""Versioned SQLAlchemy Core schema used by revision 0001."""

import sqlalchemy as sa
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR

metadata = sa.MetaData(naming_convention={
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
})
C = sa.Column
UUID = sa.Uuid
TEXT = sa.Text
TS = sa.DateTime(timezone=True)

EVIDENCE_TYPES = (
    "Chat Messages", "Call Logs", "SMS", "Contacts", "Emails",
    "Browser History", "Location Records", "Media Metadata",
    "Application Records", "Device Information",
)


def pk():
    return C("id", UUID, primary_key=True, server_default=sa.text("gen_random_uuid()"))


def created():
    return C("created_at", TS, nullable=False, server_default=sa.func.now())


def case_column():
    return C("case_id", UUID, sa.ForeignKey("cases.id"), nullable=False)


def scoped_ref(column, target, *, nullable=False):
    return (
        C(column, UUID, nullable=nullable),
        sa.ForeignKeyConstraint(["case_id", column], [f"{target}.case_id", f"{target}.id"]),
    )


def scoped_table(name, *columns):
    return sa.Table(name, metadata, pk(), case_column(), *columns, sa.UniqueConstraint("case_id", "id"))


def json_column(name, default="'{}'::jsonb"):
    return C(name, JSONB, nullable=False, server_default=sa.text(default))


roles = sa.Table("roles", metadata, C("name", TEXT, primary_key=True))
users = sa.Table(
    "users", metadata, pk(), C("email", TEXT, nullable=False, unique=True),
    C("name", TEXT, nullable=False), C("role", TEXT, sa.ForeignKey("roles.name"), nullable=False),
    C("active", sa.Boolean, nullable=False, server_default=sa.true()), created(),
)
cases = sa.Table(
    "cases", metadata, pk(), C("external_id", TEXT), C("source_namespace", TEXT, nullable=False),
    C("title", TEXT, nullable=False), C("description", TEXT), C("category", TEXT), C("city", TEXT),
    C("priority", TEXT), C("status", TEXT, nullable=False, server_default="Open"),
    C("source_created_at", TS), C("source_updated_at", TS), created(),
    sa.UniqueConstraint("source_namespace", "external_id"),
)
case_assignments = sa.Table(
    "case_assignments", metadata,
    C("case_id", UUID, sa.ForeignKey("cases.id"), primary_key=True),
    C("user_id", UUID, sa.ForeignKey("users.id"), primary_key=True),
    C("role", TEXT, sa.ForeignKey("roles.name"), nullable=False), created(),
)
imports = sa.Table(
    "dataset_imports", metadata, pk(),
    C("target_case_id", UUID, sa.ForeignKey("cases.id")),
    C("scope", TEXT, nullable=False), C("digest", sa.String(64), nullable=False),
    C("format", TEXT, nullable=False), C("storage_key", TEXT), C("package_sha256", sa.String(64)),
    C("schema_version", sa.Integer, nullable=False), json_column("counts"), created(),
    sa.UniqueConstraint("scope", "digest"), sa.UniqueConstraint("id", "target_case_id"),
    sa.CheckConstraint("digest ~ '^[0-9a-f]{64}$'", name="valid_import_digest"),
    sa.CheckConstraint(
        "(target_case_id IS NULL AND scope = 'bulk' AND storage_key IS NULL AND package_sha256 IS NULL) OR "
        "(target_case_id IS NOT NULL AND scope = target_case_id::text AND storage_key IS NOT NULL "
        "AND package_sha256 IS NOT NULL AND package_sha256 ~ '^[0-9a-f]{64}$')",
        name="valid_import_scope",
    ),
)
import_cases = sa.Table(
    "dataset_import_cases", metadata,
    C("import_id", UUID, sa.ForeignKey("dataset_imports.id"), primary_key=True),
    C("case_id", UUID, sa.ForeignKey("cases.id"), primary_key=True),
    C("target_case_id", UUID),
    sa.ForeignKeyConstraint(["import_id", "target_case_id"], ["dataset_imports.id", "dataset_imports.target_case_id"]),
    sa.CheckConstraint("target_case_id IS NULL OR target_case_id = case_id", name="valid_target_case"),
)
participants = scoped_table(
    "participants", C("external_id", TEXT, nullable=False), C("name", TEXT, nullable=False),
    C("phone", TEXT), C("email", TEXT), sa.UniqueConstraint("case_id", "external_id"),
)
devices = scoped_table(
    "devices", C("external_id", TEXT, nullable=False), C("name", TEXT, nullable=False),
    *scoped_ref("owner_id", "participants", nullable=True), C("manufacturer", TEXT),
    C("model", TEXT), C("operating_system", TEXT), C("os_version", TEXT),
    sa.UniqueConstraint("case_id", "external_id"),
)
uploads = scoped_table(
    "evidence_uploads", *scoped_ref("device_id", "devices"),
    C("import_id", UUID, nullable=False), C("external_id", TEXT), C("source_filename", TEXT, nullable=False),
    C("byte_size", sa.BigInteger), C("source_sha256", sa.String(64)), C("record_count", sa.Integer, nullable=False),
    C("source_timestamp", TS), C("status", TEXT, nullable=False, server_default="Processed"), created(),
    sa.ForeignKeyConstraint(["import_id", "case_id"], ["dataset_import_cases.import_id", "dataset_import_cases.case_id"]),
    sa.UniqueConstraint("case_id", "id", "device_id", "source_filename"),
    sa.UniqueConstraint("case_id", "import_id", "source_filename"),
    sa.CheckConstraint("byte_size >= 0 AND record_count >= 0", name="nonnegative_upload_size"),
    sa.CheckConstraint("source_sha256 ~ '^[0-9a-f]{64}$'", name="valid_source_sha256"),
)
evidence = scoped_table(
    "evidence_records", C("external_id", TEXT, nullable=False), *scoped_ref("device_id", "devices"),
    C("upload_id", UUID, nullable=False), C("category", TEXT, nullable=False),
    C("application", TEXT, nullable=False), C("content", TEXT, nullable=False),
    C("recorded_at", TS, nullable=False), C("original_timestamp", TEXT, nullable=False),
    C("source_filename", TEXT, nullable=False), C("original_record_id", TEXT, nullable=False),
    json_column("metadata"), json_column("provenance"),
    C("record_sha256", sa.String(64), nullable=False), created(),
    C("search_document", TSVECTOR, sa.Computed(
        "to_tsvector('simple'::regconfig, coalesce(application, '') || ' ' || coalesce(content, ''))", persisted=True
    )),
    sa.ForeignKeyConstraint(
        ["case_id", "upload_id", "device_id", "source_filename"],
        ["evidence_uploads.case_id", "evidence_uploads.id", "evidence_uploads.device_id", "evidence_uploads.source_filename"],
    ),
    sa.UniqueConstraint("case_id", "external_id"),
    sa.UniqueConstraint("case_id", "upload_id", "original_record_id"),
    sa.CheckConstraint(sa.column("category").in_(EVIDENCE_TYPES), name="known_evidence_type"),
    sa.CheckConstraint("record_sha256 ~ '^[0-9a-f]{64}$'", name="valid_record_sha256"),
)
evidence_participants = scoped_table(
    "evidence_participants", *scoped_ref("evidence_id", "evidence_records"),
    *scoped_ref("participant_id", "participants"), C("position", sa.Integer, nullable=False),
    sa.UniqueConstraint("case_id", "evidence_id", "position"),
    sa.CheckConstraint("position >= 0", name="nonnegative_participant_position"),
)
evidence_relationships = scoped_table(
    "evidence_relationships", *scoped_ref("source_id", "evidence_records"), *scoped_ref("target_id", "evidence_records"),
    C("kind", TEXT, nullable=False), json_column("details"), created(),
    sa.UniqueConstraint("case_id", "source_id", "target_id", "kind"),
    sa.CheckConstraint("source_id <> target_id", name="distinct_relationship_endpoints"),
)
embeddings = scoped_table(
    "evidence_embeddings", *scoped_ref("evidence_id", "evidence_records"),
    C("model_name", TEXT, nullable=False, server_default="BAAI/bge-m3"), C("model_version", TEXT, nullable=False),
    C("dimensions", sa.Integer, nullable=False, server_default="1024"), json_column("configuration"),
    C("embedding", Vector(1024), nullable=False), created(),
    sa.CheckConstraint("dimensions = 1024", name="embedding_dimension_matches_storage"),
    sa.UniqueConstraint("case_id", "evidence_id", "model_name", "model_version"),
)
findings = scoped_table(
    "findings", C("external_id", TEXT), C("title", TEXT, nullable=False), C("description", TEXT, nullable=False),
    C("status", TEXT, nullable=False, server_default="Pending Human Review"),
    C("author_id", UUID, sa.ForeignKey("users.id")), C("notes", TEXT), json_column("provenance"), created(),
    sa.UniqueConstraint("case_id", "external_id"),
)
finding_evidence = scoped_table(
    "finding_evidence", *scoped_ref("finding_id", "findings"), *scoped_ref("evidence_id", "evidence_records"),
    sa.UniqueConstraint("case_id", "finding_id", "evidence_id"),
)
reports = scoped_table(
    "reports", C("external_id", TEXT), C("title", TEXT, nullable=False), C("status", TEXT, nullable=False),
    C("author_id", UUID, sa.ForeignKey("users.id")), json_column("document"), created(),
    sa.UniqueConstraint("case_id", "external_id"),
)
audits = scoped_table(
    "audit_logs", C("actor_id", UUID, sa.ForeignKey("users.id")), C("action", TEXT, nullable=False),
    C("import_id", UUID), json_column("details"), created(),
    sa.ForeignKeyConstraint(["import_id", "case_id"], ["dataset_import_cases.import_id", "dataset_import_cases.case_id"]),
)
sessions = scoped_table(
    "investigation_sessions", C("user_id", UUID, sa.ForeignKey("users.id"), nullable=False),
    C("title", TEXT, nullable=False), created(),
)
messages = scoped_table(
    "investigation_messages", *scoped_ref("session_id", "investigation_sessions"),
    C("role", TEXT, nullable=False), C("content", TEXT, nullable=False), created(),
    sa.CheckConstraint("role IN ('user', 'assistant', 'system')", name="known_message_role"),
)
citations = scoped_table(
    "response_evidence_citations", *scoped_ref("message_id", "investigation_messages"),
    *scoped_ref("evidence_id", "evidence_records"), C("excerpt", TEXT),
    sa.UniqueConstraint("case_id", "message_id", "evidence_id"),
)

sa.Index(None, evidence.c.case_id, evidence.c.recorded_at)
sa.Index(None, evidence.c.case_id, evidence.c.category, evidence.c.recorded_at)
sa.Index(None, evidence.c.case_id, evidence.c.device_id, evidence.c.recorded_at)
sa.Index(None, evidence.c.case_id, evidence.c.application)
sa.Index(None, evidence_participants.c.case_id, evidence_participants.c.participant_id)
sa.Index(None, evidence.c.search_document, postgresql_using="gin")
sa.Index(None, audits.c.case_id, audits.c.created_at)
sa.Index(None, messages.c.case_id, messages.c.session_id, messages.c.created_at)
