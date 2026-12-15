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
- Headless Chrome exercised case switching, cited account queries, submitting a pending finding, following citations, importing a file, opening synthetic records in the explorer, theme switching and PDF generation. Map tiles were stubbed. Full keyboard accessibility, print appearance and live tile delivery still need manual checks.
