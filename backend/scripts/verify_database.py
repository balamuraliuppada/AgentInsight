"""Print database connectivity, migration status, and imported record counts."""

import argparse
import json

import sqlalchemy as sa

from app.db.session import database_engine
from app.models import schema_v1 as db


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--list-cases", action="store_true")
    args = parser.parse_args()
    engine = database_engine()
    try:
        with engine.connect() as conn:
            server = conn.scalar(sa.text("SHOW server_version"))
            vector = conn.scalar(sa.text("SELECT extversion FROM pg_extension WHERE extname = 'vector'"))
            if not vector:
                raise SystemExit("pgvector is missing. Apply the Alembic migrations.")
            stats = {
                "postgresql": server,
                "pgvector": vector,
                "migration": conn.scalar(sa.text("SELECT version_num FROM alembic_version")),
                "database_bytes": conn.scalar(sa.text("SELECT pg_database_size(current_database())")),
                "evidence_table_bytes_with_indexes": conn.scalar(
                    sa.text("SELECT pg_total_relation_size('evidence_records')")
                ),
                "records": {table.name: conn.scalar(sa.select(sa.func.count()).select_from(table))
                            for table in (db.cases, db.participants, db.devices, db.uploads, db.evidence,
                                          db.evidence_participants, db.findings, db.reports, db.users,
                                          db.audits, db.embeddings)},
                "imports": [dict(row) for row in conn.execute(sa.select(
                    db.imports.c.id, db.imports.c.format, db.imports.c.target_case_id, db.imports.c.counts,
                ).order_by(db.imports.c.created_at)).mappings()],
            }
            if args.list_cases:
                stats["cases"] = [dict(row) for row in conn.execute(sa.select(
                    db.cases.c.id, db.cases.c.external_id, db.cases.c.title,
                ).order_by(db.cases.c.title)).mappings()]
            print(json.dumps(stats, indent=2, default=str))
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
