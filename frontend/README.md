# AgentInsight

AI-Powered Digital Forensic Intelligence. AgentInsight is a B.Tech CSE frontend demonstration for post-extraction UFDR analysis.

## Start locally

Use Node.js 20 or newer.

```sh
cd frontend
npm ci
cp .env.example .env
npm run dev
```

Open the Vite URL printed in the terminal. The first visit opens an Administrator demo session. Use the profile menu to log out and test the login or choose a different role from /login.

| Role | Email | Demo password |
| --- | --- | --- |
| Administrator | admin@agentinsight.demo | Demo2025! |
| Investigator | investigator@agentinsight.demo | Demo2025! |
| Reviewer | reviewer@agentinsight.demo | Demo2025! |

Demo authentication and access checks demonstrate interface behavior. Production role enforcement, case authorization, and password recovery require the backend. The shared demo password is public fixture data. Demo edits live in memory and reset on reload. The demo session and UI preferences use browser storage.

## Checks

```sh
npm test
npm run lint
npm run build
```

## Structure

- `src/components` contains the application shell, shared controls, and Plotly wrapper.
- `src/pages` contains the route-level investigation, evidence, reporting, and administration views.
- `src/context` manages session, case selection, preferences, and workspace data.
- `src/services` contains Axios configuration and API adapters.
- `src/mocks` contains deterministic synthetic records.
- `src/styles` contains the theme, responsive layout, and print styles.
- `test` tests coverage, references, role login, search, retrieval, graph, and timeline behavior.

## Demonstration behavior

- Five independent cases provide 510 artefacts, ten devices, twenty named participants, fifteen findings, and fifty seed audit events.
- Uploads check filename extension and size and may compute a genuine SHA-256 digest using Web Crypto in a secure browser context. Parsing, normalization, embeddings, and indexing are simulated and add three labeled synthetic examples per file to the selected case. File contents are never parsed into evidence. UFDR support is planned.
- AI retrieval uses deterministic rules and scoped references. Semantic and hybrid search simulate ranking using literal terms. Audit entries are mutable. Reports are synthetic and use the browser print dialog for PDF saving.
- The phone/account filter accepts masked phone numbers and account IDs such as AC-101. Map time filters use UTC and can span midnight.
- Map tiles come from OpenStreetMap. Recorded points continue to render when tiles fail. The optional line connects points in timestamp order.

## Deployment and datasets

Use `frontend` as the deployment root, `npm run build` as the build command, and `dist` as the output directory. Dataset generation and case package formats are documented in the [datasets README](../datasets/README.md). For phase verification, see the [project progress log](../docs/FRONTEND_PROGRESS.md).

## Operating modes

Use **Demo Mode** or **Live Mode** in the top navigation. Demo opens by default and runs on Vercel or locally without a backend. The browser remembers the last mode in local storage. A switch prompts when there are unsaved changes, cancels requests from the old mode, and opens a fresh workspace for the selected source. Demo data and the demo session remain separate from Live Mode. Live sign-in starts fresh after a switch away or a page refresh. Demo reports retain their demonstration label in preview and print.

| Build-time setting | Default | Purpose |
| --- | --- | --- |
| `VITE_DATA_MODE` | `demo` | Initial mode when no preference is saved. A deployment can opt into `live`. |
| `VITE_API_BASE_URL` | `http://localhost:8000/api/v1` | Public backend base URL for Live Mode. |
| `VITE_API_HEALTH_PATH` | `/health` | Health path appended to the API base URL. |

The runtime selector replaces `VITE_USE_MOCK_API`. Leave the mode default unchanged for a standalone Vercel deployment. Configure an HTTPS API URL and the frontend origin in backend CORS when deploying Live Mode. Treat all Vite variables as public.

## Phase 5 adapter contract

The Live Mode adapter is prepared for future FastAPI endpoints. The health route should return successful JSON such as `{"status":"ok"}`. Connecting, Connected and Unavailable describe the health check. A failed check offers **Retry Connection** and **Switch to Demo Mode**. Unsupported feature endpoints show an error and never substitute demo records.

The provisional `POST /auth/login` adapter accepts `{email,password}` and expects `{user,access_token}`. The bearer stays in memory and is attached only to live API requests that require authentication. Live list endpoints currently expect JSON arrays of the existing frontend record shapes. CRUD, search and investigation paths are adapters to verify against the eventual FastAPI contract. The live investigator expects `{answer,evidenceIds}` and renders only references present in the active case. Live evidence uploads and password reset stay unavailable until their endpoints and contracts exist. Audit events for live operations belong on the server.

The backend must own authentication, permissions, tenant and case scoping, upload jobs, one-way audit storage, original evidence custody, indexing, and evidence-linked model output. Configure credentials, model keys, PostgreSQL, pgvector, and LangChain on the backend.

The cases are set in Visakhapatnam, Hyderabad, Kolkata, Kochi, and Pune. Fixture locations use public landmarks. Phone identifiers use masked +91 numbers that stay consistent across call, message, and contact records. Original timestamps use IST (+05:30), and normalized timestamps use UTC.
