# Phase 4 database and import tools

For the complete backend, use the [Docker startup instructions](#phase-5-api). The database-only commands below support running the import tools on the host.

Use Python 3.11 and Docker Compose. From the repository root, create the environment file and set `PGPASSWORD` to a local secret before starting PostgreSQL. The default port is 55432 and the port binding is local to the host.

```powershell
Copy-Item backend/.env.example backend/.env
# Set PGPASSWORD in backend/.env with your editor.
docker compose up -d --wait db
docker compose ps

Set-Location backend
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m alembic upgrade head
python -m scripts.verify_database
```

On Linux or macOS, create and activate the environment with `python3.11 -m venv .venv` and `source .venv/bin/activate`. Both Alembic and the CLI read `backend/.env` by default. Process environment variables override the file. Changing PostgreSQL credentials in the environment after initializing its volume does not change the credentials stored by PostgreSQL.

## Import datasets

Run these commands from `backend/`. Start with the existing 1,000-record export. A directory selects JSONL, JSON, XML, or CSV in that order. Passing a specific generated file selects that representation. Pass `evidence.csv` to import the full CSV table set in its directory. CSV exports require their manifest. Bulk ZIPs select one canonical representation and verify it against the package manifest. An adjacent outer manifest, when it lists the ZIP, also verifies the archive checksum.

```powershell
python -m scripts.import_dataset bulk ../datasets/generated-dataset/verified-1k
python -m scripts.import_dataset bulk ../datasets/generated-dataset/verified-10k/evidence.csv
python -m scripts.import_dataset bulk ../datasets/generated-dataset/verified-100k/dataset.jsonl
```

The case importer requires the internal UUID of a previously created case. Create a target manually or list existing cases. The package's external case ID is retained in provenance. It cannot select or create the target case.

```powershell
$caseId = python -m scripts.import_dataset create-case --title "Financial Fraud Review"
python -m scripts.import_dataset case ../datasets/generated-dataset/case-wise/CASE-001-Financial-Fraud.zip --target-case $caseId
python -m scripts.verify_database --list-cases
```

The importer stages one representation in a temporary SQLite file and uses batches of 1,000 evidence records. The entire import commits in one transaction. Repeated bulk representations with the same canonical rows resolve to the same import. Case packages are deduplicated within the selected case. A changed package with colliding evidence IDs is rejected. External evidence IDs are case-scoped. Bulk case IDs are scoped to the corpus digest, so overlapping presets can coexist as independent datasets.

The tools verify available checksums and manifest counts for the imported representation. Standalone JSON, JSONL and XML also work without a manifest, with schema and relational checks but no external checksum assertion. The case importer requires the exact five files, validates their checksums, and checks participant and device ownership. It reads members directly without extracting paths. Size and expansion limits apply. XML defers to a parser with DTD and entity protections. Import progress marked as pending indicates rows that have yet to commit.

The database stores fresh import audit events. Bulk findings are imported as pending human review, with the source status recorded in provenance. Fixture users, permissions and audit events are excluded, and case packages cannot supply findings or accounts. Evaluation questions, answer keys, and relevance labels stay outside the operational database. These imports accept the documented AgentInsight synthetic formats. There is no native UFDR parser.

## Schema and authorization

Roles and user-to-case assignments support future authorization. Cases own participants, devices and findings. An import owns case membership and logical uploads. Each evidence record references its case, device, logical upload and original source record. Composite foreign keys keep participant links, evidence relationships, finding links, embeddings, investigation messages, and response citations within the same case. Source content, evidence-participant rows, and database audit records are append-only for ordinary row updates and deletes.

Phase 5 must authorize the authenticated user and their assigned case role before every read, write, upload and citation lookup. Composite keys enforce integrity even when callers make mistakes. They grant no access by themselves. The database owner can change schema, privileges and triggers, so do not give that role to a future API process. Define a restricted runtime database role and the intended row-level access policy before connecting the API.

The evidence table has case, category, timestamp, application, device, source upload, and external ID access paths. Its generated `tsvector` and GIN index prepare PostgreSQL full-text search. Embeddings use `vector(1024)` and default to `BAAI/bge-m3`, with model version and configuration stored per evidence record. A different dimension requires a migration or separate compatible storage. No embeddings are generated by the import tools.

The optional HNSW cosine index is intentionally deferred until vectors exist. After the initial embedding load, run this command with PostgreSQL client tools and your local credentials. Run it outside a transaction. [pgvector index guidance](https://github.com/pgvector/pgvector#indexing)

```powershell
psql -h 127.0.0.1 -p 55432 -U agentinsight -d agentinsight -f scripts/create_vector_index.sql
```

## Verify and maintain PostgreSQL

From `backend/`, run the tests against an isolated PostgreSQL server. Integration tests create uniquely named disposable databases and test upgrade, downgrade and re-upgrade. The test account needs database creation and extension privileges. Without the flag, the tests that need PostgreSQL skip. The tests for the existing bulk files also skip if the local generated dataset is absent.

```powershell
$env:AGENTINSIGHT_TEST_DB = "1"
python -m pytest -q
Remove-Item Env:AGENTINSIGHT_TEST_DB
```

From the repository root, stop and restart without removing the data volume.

```powershell
docker compose stop db
docker compose up -d --wait db
```

Use PostgreSQL 16 or newer client tools to back up the database and restore into a fresh database. Adjust the port and account to match the environment. The tools prompt for a password if needed.

```powershell
pg_dump -h 127.0.0.1 -p 55432 -U agentinsight -d agentinsight -Fc -f agentinsight.dump
createdb -h 127.0.0.1 -p 55432 -U agentinsight agentinsight_restore
pg_restore -h 127.0.0.1 -p 55432 -U agentinsight --exit-on-error -d agentinsight_restore agentinsight.dump
```

Back up `AGENTINSIGHT_STORAGE_DIR` alongside the database during a quiet period. Original case ZIPs are stored at `case-packages/<sha256>.zip` below that directory, and the import row stores the relative key and hash. Use a private local filesystem supporting atomic hard links. A process failure after the archive is saved and before commit can leave an unreferenced file. Review any unreferenced files against a database backup before cleanup. Restore the storage backup at the configured location as well as restoring PostgreSQL.

See the [Phase 4 verification log](../docs/PHASE4_PROGRESS.md) for measured results.

## Phase 5 API

From the repository root, copy `backend/.env.example` to `backend/.env` if the file is missing. Keep the existing database name, user and password for an initialized volume. Configure `JWT_SECRET` with an independently generated secret of at least 32 characters if it is missing. To provision the first administrator, set `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` with a password of at least 12 characters. The name is optional. Keep the environment file private. Use single quotes around values containing literal dollar signs so Compose preserves them.

```powershell
docker compose up -d --build
```

Compose loads `backend/.env` into the services. The backend waits for an authenticated PostgreSQL health check at `db:5432`, migrates the schema, provisions the first administrator if configured, and starts Uvicorn. Provisioning skips databases with an existing administrator. You can clear the bootstrap variables after first use or create an account interactively with `docker compose exec backend python -m scripts.create_admin --email admin@example.org --name Administrator`.

The existing `postgres_data` volume and the default evidence directory at `backend/.local-storage` persist across restarts. For a custom existing evidence directory, set `EVIDENCE_HOST_DIR` to its host path in the root `.env` before starting. Set host port overrides `PGPORT` and `API_PORT` in the root `.env` or shell when needed. Compose uses those values for interpolation and uses `backend/.env` for container settings. Defaults are 55432 and 8000 on loopback. Keep the same Compose project name to reuse the existing database volume.

Open [Swagger UI](http://127.0.0.1:8000/docs). Use `POST /api/v1/auth/login` to obtain an access token, then use **Authorize** in Swagger. Use `POST /api/v1/cases` to create a case and keep the returned UUID. Run the upload example below from `backend/`.

```powershell
$api = 'http://127.0.0.1:8000/api/v1'
$session = Invoke-RestMethod -Method Post -Uri "$api/auth/login" -ContentType 'application/json' -Body (@{
  email = (Read-Host 'Administrator email')
  password = (Read-Host 'Administrator password' -MaskInput)
} | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($session.access_token)" }
$case = Invoke-RestMethod -Method Post -Uri "$api/cases" -Headers $headers -ContentType 'application/json' -Body '{"title":"Financial Fraud Review"}'
$path = '../datasets/generated-dataset/case-wise/CASE-001-Financial-Fraud.zip'
$hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
curl.exe -H "Authorization: Bearer $($session.access_token)" -H "X-Content-SHA256: $hash" -F "file=@$path" "$api/cases/$($case.id)/uploads"
Invoke-RestMethod -Uri "$api/cases/$($case.id)/evidence?limit=10" -Headers $headers
```

Upload a case-wise ZIP, standalone case JSON or XML as `file`. JSONL uses a synthetic dataset header followed by `{table,record}` rows for one case, its participants, devices and evidence. For CSV send `evidence.csv` as `file` and the four files `case.csv`, `participants.csv`, `devices.csv` and `manifest.json` as repeated `files` fields. CSV source bytes are retained together in a ZIP. Other valid originals are retained byte for byte under the recorded hash. A caller-supplied checksum is optional, and ZIP and CSV manifests provide additional file checksums. Upload progress is synchronous in this phase. The response and status endpoint distinguish completed, duplicate and failed attempts. These formats are synthetic AgentInsight reports with no native UFDR parser.

Run `python -m pytest -q` from `backend`. The database cases require `AGENTINSIGHT_TEST_DB=1` and PostgreSQL 16 test credentials for a server that can create and drop uniquely named disposable test databases. Set those environment values for a separate Compose project and port. Keep development databases and their volumes outside the test project. The compatibility tests use existing local Phase 3 exports when present.

The frontend stays on its existing Demo and Live Mode code. Phase 6 must adapt list envelopes, snake_case fields, scoped URLs, mutation methods, refresh/logout, and multipart upload controls. Login returns the existing `{user,access_token}` fields plus `refresh_token` and `token_type`. `/api/v1/health` serves liveness and `/api/v1/ready` verifies PostgreSQL, pgvector and the expected migration.

[Complete Phase 5 routes and verification log](../docs/PHASE5_PROGRESS.md)
