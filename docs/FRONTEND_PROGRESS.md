# AgentInsight frontend progress

## Implemented

- Vite setup, Bootstrap design system, responsive shell, theme and case switching, and demo authentication routes.
- Deterministic fixture data and Axios service adapters with mock counterparts.
- Dashboard, case list and detail views, staged uploads, read-only evidence inspection, search, and cited AI investigation.
- Entity analysis, Cytoscape relationships, Plotly timeline, Leaflet locations, and evidence reference navigation.
- Finding review, report drafts and printable previews, simulated accounts, audit history, and settings.
- Automated tests for mock login, fixture integrity, case-specific search and citations, and analytics inputs.

## Decisions and pending integration

- The initial demo session opens the dashboard. Logout returns to the sign-in form. Workspace changes are in memory.
- Ingestion stages and the AI engine run as simulations. Browser Web Crypto calculates file hashes when available. Each demo upload adds three synthetic records to the active case. No file content is parsed.
- FastAPI integration, production authentication, server-side permissions, UFDR parsing, semantic retrieval, and durable storage are future work.

## Verification

- ESLint and all nine automated tests passed. Regression coverage includes linked finding reviews, UTC filters, identifier matching and simulated imports.
- Production bundling passed. Vite reports the size of the lazy Plotly chunk.
- Headless Chrome checked all 16 main routes at 360, 390, 768 and 1440 pixels after layout settled. It verified the skip link receives first keyboard focus, loaded live map tiles, and generated a PDF report. Case list and report print screenshots were inspected. Previous checks covered case switching, citations, findings, synthetic imports and theme switching.
- Screenshots of all 16 routes were captured in both themes at desktop and mobile sizes. A contact sheet was reviewed, and accessible form labels were corrected on the affected pages. An automated control-name scan passed on the corrected upload, timeline, map, report builder and settings pages.
- Plotly is loaded lazily using its basic distribution. The dashboard and timeline use scatter traces. The approximately 1.1 MB minified Plotly chunk remains a build warning, and a custom distribution has not been verified.
- Screen reader software was not available in the test environment. Full screen reader and keyboard workflow testing remain outstanding.

## Phase 3 synthetic dataset generator

- Added a seeded command-line generator with configurable case count and activity volume. Cases use the five existing scenarios with distinct participants, devices and evidence references.
- Exports a validated JSON corpus, separate evaluation questions and answer keys, and a manifest with counts and SHA-256 digests. Simulated upload entries refer to logical source filenames.
- Verified the five-case baseline and a 20-case export with 6,040 evidence records and 40 evaluation questions. Repeated exports matched byte for byte, and both manifest digests matched the exported data. All 12 tests and ESLint passed.

### Benchmark verification

- Generated exactly 1,000, 10,000, 100,000 and 500,000 evidence records. These runs produced 300, 750, 1,500 and 3,000 evaluation questions, respectively.
- Parsed JSON, JSONL, CSV and synthetic XML exports. Checked ZIP contents and checksum integrity, including the 100,000-record package. Verified all manifest hashes and byte-for-byte repeatability across the five formats in the 1,000-record run.
- All 15 automated tests and ESLint passed. The benchmark work leaves the frontend application and demo fixtures unchanged. See the README for commands, schemas and limitations.

### Case-wise report verification

- Generated 100 independent case ZIPs with 500,000 evidence records under `generated-dataset/case-wise`. Verified every archive's entries, record counts, SHA-256 checksums, device ownership, case isolation and source references. Compared the evidence and provenance identifiers with the existing 500,000-record corpus.
- Exported 3,000 matching research questions and their answer keys and relevance labels separately. The case archive allowlist excludes evaluation data, system users, audit logs and predefined findings.
- All 17 tests and ESLint passed. The integration test verified byte-identical repeat ZIPs and consistent standalone JSON, XML and CSV records across ten cases. A fresh bulk 1,000-record run reproduced the previously verified manifest.

## Repository organization before Phase 4

- Separated the generator, dataset tests and local exports into `datasets/`. Moved the existing export directory in place and verified matching paths, sizes and timestamps for all 353 generated files. The generator reads the canonical demo fixtures in `frontend/src/mocks/dataset.js`.
- Kept the React application, frontend tests and deployment root in `frontend/`. Frontend lint, all nine frontend tests and the production build passed. The existing Plotly chunk-size warning remains.
- All eight dataset tests passed. A one-case run produced 102 evidence records, a ZIP and standalone JSON, XML and CSV reports, plus 30 separate evaluation questions.

## Frontend operating modes before Phase 5

- Added the Demo Mode and Live Mode selector to the top navigation. The browser remembers the selected mode. Switching prompts before discarding drafts, cancels the outgoing request scope, and remounts its workspace.
- Services take an explicit data source. The demo workspace stays in memory and its browser session has separate keys. Live sign-in stays in memory and uses only credentials returned by the live API. Live audit writes, evidence upload processing, and password reset require backend support.
- Demo reports remain labelled in preview and print. The map keeps its evidence markers and coordinates when external tiles fail.
- ESLint, all 14 automated tests and the production build passed. Headless Chrome verified desktop and mobile layouts at 360, 390, 768 and 1440 pixels, both themes, offline demo and maps, mode persistence, draft confirmation, report marking, connection failure and retry, separate authentication and cases, and cancellation of a delayed live response.
- Browser Live Mode checks used stubbed API responses. The actual FastAPI endpoints and Vercel deployment were outside this verification. The existing Plotly bundle-size warning remains.
