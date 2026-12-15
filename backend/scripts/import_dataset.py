"""Run with python -m scripts.import_dataset from backend/."""

import argparse
import csv
import json
import sys
import zipfile
from dataclasses import asdict
from pathlib import Path
from uuid import UUID
from xml.etree.ElementTree import ParseError

import ijson
import sqlalchemy as sa
from defusedxml.common import DefusedXmlException
from pydantic import ValidationError

from app.core.config import Settings
from app.db.session import database_engine
from app.models import schema_v1 as db
from app.services.dataset_import.importer import import_bulk, import_case


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    bulk = sub.add_parser("bulk", help="Import a Phase 3 bulk directory or canonical file")
    bulk.add_argument("path", type=Path)
    case = sub.add_parser("case", help="Import a case ZIP into an existing case using its internal UUID")
    case.add_argument("path", type=Path)
    case.add_argument("--target-case", type=UUID, required=True)
    create = sub.add_parser("create-case", help="Manually create a target case and print its UUID")
    create.add_argument("--title", required=True)
    args = parser.parse_args()
    engine = None
    try:
        settings = Settings()
        engine = database_engine(settings)
        if args.command == "create-case":
            if not args.title.strip():
                parser.error("Case title must not be empty")
            with engine.begin() as conn:
                identifier = conn.scalar(db.cases.insert().values(
                    title=args.title.strip(), source_namespace="manual",
                ).returning(db.cases.c.id))
            print(identifier)
            return 0
        if args.command == "bulk":
            result = import_bulk(engine, args.path)
        else:
            result = import_case(engine, args.path, args.target_case, settings.storage_path)
        print(json.dumps(asdict(result), default=str))
        return 0
    except sa.exc.IntegrityError as exc:
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
        print(f"Import rejected by database constraint {constraint or 'integrity check'}. Rolled back.",
              file=sys.stderr)
        return 1
    except (sa.exc.SQLAlchemyError, ValidationError):
        print("Database operation failed. Check environment, connectivity, and migration status.", file=sys.stderr)
        return 1
    except (ValueError, OSError, csv.Error, zipfile.BadZipFile, ijson.JSONError, DefusedXmlException, ParseError) as exc:
        print(f"Import rejected: {exc}", file=sys.stderr)
        return 1
    finally:
        if engine is not None:
            engine.dispose()


if __name__ == "__main__":
    sys.exit(main())
