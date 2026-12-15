# Phase 4 database verification

The implementation adds a loopback PostgreSQL 16 Compose service with a persistent volume, environment settings, Alembic revision `0001`, SQLAlchemy tables, bulk and case-wise import commands, and database verification and tests. The frontend and generator were left intact.

## Measured imports

The isolated Compose project ran PostgreSQL 16.14 and pgvector 0.8.2. Migration `0001` was applied using Python 3.11.18. Measurements include checksum and schema validation, staging, insertion and transaction commit. Database size is cumulative after each import and includes indexes and catalog data.

| Import | Representation | Cases added | Evidence added | Elapsed | Cumulative database bytes |
| --- | --- | ---: | ---: | ---: | ---: |
| Verified 1,000 | JSONL | 10 | 1,000 | 0.61 s | 11,418,647 |
| Verified 10,000 | CSV | 25 | 10,000 | 4.37 s | 31,063,063 |
| Verified 100,000 | JSONL | 50 | 100,000 | 68.06 s | 215,653,399 |
| Financial Fraud package | Case ZIP | 1 | 5,000 | 1.86 s | 225,508,375 |

The package import targeted an explicitly created database case. Repeating the same package took 0.47 seconds and added zero rows. The retained ZIP's SHA-256 matched the recorded hash. A normal Compose stop and start retained migration `0001`, 86 cases, 116,000 evidence records, 255 pending-review findings and 86 import audit events. The evidence table and its indexes occupied 154,116,096 bytes after restart.

## Test coverage

All seven tests passed in 3.06 seconds on the final Python 3.11 run. The disposable-database suite exercises upgrade, downgrade and re-upgrade, cross-case constraints, append-only evidence, duplicate imports, case ownership, rollback, malformed formats, checksum verification, vector dimensions and cosine distance. Importing the 1,000-record dataset through JSON, JSONL, CSV, XML and its bulk ZIP resolves to a single set of records. Fixture users and evaluation labels are excluded.

## Limits and remaining work

- The 500,000-record preset was not benchmarked in PostgreSQL. The importer stages records on disk and batches inserts to avoid loading the evidence corpus in memory.
- The optional HNSW index is deferred until embedding generation. The indexed full-text document is present.
- Case and record integrity constraints are active. API authorization, least-privilege runtime roles, and a backend ingestion service remain Phase 5 work. No embeddings, HTTP endpoints, or retrieval engine were added.
- The corpus and case packages are synthetic AgentInsight formats. Original case ZIPs are stored locally by checksum and need a separate storage backup.

[Startup, import and verification commands](../backend/README.md)
