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
