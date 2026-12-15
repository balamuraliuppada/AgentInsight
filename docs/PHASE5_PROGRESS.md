# Phase 5 backend

The API uses FastAPI routers under `backend/app/api/`, shared request schemas and dependencies, SQLAlchemy Core repositories, and authentication and upload services. Alembic revision `0002` adds password credentials, token sessions, append-only security audit events and upload attempts. The existing forensic tables and Phase 4 importer remain in use.

## Endpoint summary

All routes below start with `/api/v1`. Case-scoped suffixes begin with `/cases/{case_id}`. Lists return `items`, `total`, `limit` and `offset`.

| Area | Methods and paths |
| --- | --- |
| Health | GET `/health`, `/ready` |
| Authentication | POST `/auth/login`, `/auth/refresh`, `/auth/logout`. GET `/auth/me`. |
| Users | GET and POST `/users`. GET and PATCH `/users/{account_id}`. |
| Dashboard | GET `/dashboard` |
| Cases | GET and POST `/cases`. GET and PATCH the case. POST case `/archive`. GET case `/statistics`. |
| Assignments | GET case `/assignments`. PUT and DELETE case `/assignments/{account_id}`. |
| Evidence | GET case `/evidence`, `/evidence/{record_id}`, `/timeline` and `/locations`. Evidence queries accept keyword, type, application, device, participant, date and ordering filters. |
| People and devices | GET case `/participants`, `/participants/{participant_id}`, `/participants/{participant_id}/communications`, `/devices`, `/devices/{device_id}` and `/relationships`. |
| Uploads | GET and POST case `/uploads`. GET case `/uploads/{upload_id}`. |
| Findings | GET and POST case `/findings`. GET and PATCH case `/findings/{finding_id}`. POST its `/submit` and `/review` actions. |
| Reports | GET and POST case `/reports`. GET case `/reports/{report_id}`. |
| Audit | GET `/audits` within accessible cases and administrator-only `/audits/security`. |

## Decisions and integration work

- JWTs have distinct access and refresh types. A refresh replay revokes its session. Deactivation, role changes, and logout revoke sessions. Argon2id hashes stay in a separate credentials table. Use a trusted reverse proxy with TLS and authentication rate limiting for deployment.
- Administrators can access all cases. Investigators and reviewers require an assignment matching their role. Reviewers can read evidence and decide submitted findings. Reports are built on the server from verified findings. Administrator review still requires a different author.
- Imports run synchronously with bounded multipart requests. Database insertion uses the existing transactional importer. A server interruption can leave an upload attempt marked Processing for operator reconciliation. The API excludes accounts, findings, reports and audit events supplied by uploaded packages.
- The frontend is unchanged. Phase 6 must connect the documented endpoint shapes to Live Mode. Demo Mode continues to operate independently. No embedding generation, vector retrieval, AI integration, proprietary UFDR parsing or advanced analytics was added.

[Setup, configuration and upload commands](../backend/README.md)

## Docker deployment

Run `docker compose up -d --build` from the root after configuring `backend/.env`. The Python 3.14 container runs Alembic and optional first administrator provisioning before starting Uvicorn. PostgreSQL keeps the existing named volume. The evidence mount uses the default host storage directory and can be redirected to an existing directory through `EVIDENCE_HOST_DIR`.
