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

Frontend authentication and access checks demonstrate interface behavior. Real authentication, role enforcement, case authorization, and password recovery require backend implementation. The shared demo password is public fixture data. Mock workspace edits live in memory and reset on reload. The session and UI preferences use browser storage.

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

## Generate a synthetic dataset

From `frontend`, run the generator with the bundled demo defaults or pass a seed, case count and activity multiplier.

```powershell
npm run dataset:generate
npm run dataset:generate -- --seed 42 --cases 20 --scale 3 --out generated-dataset/run-42
```

The output directory must be new. The defaults export five cases, 510 evidence records and ten evaluation questions. The case count cycles through the five demo scenarios with separate people, devices and evidence references for each case. The scale multiplies activity rows per case and keeps one inventory record per device. Identical options reproduce identical files. Increasing the scale keeps existing evidence IDs and records intact.

| File | Contents |
| --- | --- |
| `dataset.json` | Cases, users, participants, devices, evidence, findings, uploads and audits |
| `evaluation.json` | Answerable and unanswerable questions, expected answers and supporting evidence IDs |
| `manifest.json` | Schema version, generator options, record counts and SHA-256 digests of the two exports |

Keep the evaluation file separate from the retrieval corpus. Source filenames and upload sizes are simulated provenance. The generator exports structured records from the demo fixtures and leaves the in-app mock dataset intact.

### Benchmark datasets

Pass `--size` for an exact evidence count. It takes the place of `--cases` and `--scale`. Choose one or more formats with `--formats`. It defaults to JSON.

```powershell
npm run dataset:generate -- --size 1000 --seed 42 --formats json,jsonl,csv,xml,zip --out generated-dataset/benchmark-1k
npm run dataset:generate -- --size 100000 --seed 42 --formats jsonl --out generated-dataset/benchmark-100k
npm run dataset:generate -- --size 500000 --seed 42 --formats jsonl --out generated-dataset/benchmark-500k
```

| Evidence records | Independent cases | Evaluation questions |
| ---: | ---: | ---: |
| 1,000 | 10 | 300 |
| 10,000 | 25 | 750 |
| 100,000 | 50 | 1,500 |
| 500,000 | 100 | 3,000 |

| Format | Schema |
| --- | --- |
| JSON | `dataset.json` has schema version, configuration, and arrays keyed by table name. |
| JSONL | `dataset.jsonl` has one object per line with `table` and `record` keys. Filter on `table === "evidence"` for evidence-only indexing. |
| CSV | One UTF-8 file per table. The first row names the fields. Nested objects and arrays are JSON inside quoted CSV cells. |
| XML | `synthetic-forensic-report.xml` uses an AgentInsight-specific `SyntheticForensicReport` root, named tables and records. Field values are JSON encoded and XML escaped. |
| ZIP | `synthetic-forensic-report.zip` contains the synthetic XML report, any requested JSON, JSONL and CSV files, and `package-info.json` with corpus checksums. ZIP creation requires Python 3 on PATH. Set `AGENTINSIGHT_PYTHON` to use another Python executable. |

The benchmark schema adds `ownerId` on devices and case-local links through `participantIds`, `deviceId`, `sourceFile`, and conversation, reference and confirmation fields in evidence metadata when applicable. Each case has three storylines that connect chat, email, browser history, calls and recorded locations. Everyday activity, same-subject decoys, vague references, and simultaneous records on a second device test whether retrieval preserves context and attribution.

The evaluation files stay beside the corpus, outside the ZIP. Join them through the question ID.

| File | Fields |
| --- | --- |
| `evaluation-questions.jsonl` | `id`, `caseId`, `category`, `question` |
| `evaluation-answers.jsonl` | `questionId`, `answerable`, `expectedAnswer`, and the structured `query` used for validation |
| `evaluation-relevance.jsonl` | `questionId`, `evidenceId`, `label`. Labels are supporting, distractor, ambiguous, or misleading-correlation. Unlabelled rows have no judgment. |

Before export, validation checks case isolation, unique identifiers, device ownership, source records, UTC and capture timestamps, and cited evidence. It recomputes benchmark answers and supporting references from the corpus. The outer manifest hashes the exact bytes written, including the ZIP and evaluation files. ZIP reproducibility assumes the same Python and compression library versions.

The reports are synthetic and use a project-specific format. Genuine UFDR parsing, compatibility, and original evidence custody are outside this format. Questions are deterministic variants of ten investigation tasks across multiple cases. They can test retrieval against known evidence but cannot measure coverage of real investigations. The generator holds structured records in memory and streams output encoding. For large runs, select the formats you need to limit disk use. Generated directories contain a local Git ignore rule, and the default output directory is ignored by the repository.

## Backend integration

Set `VITE_API_BASE_URL` and switch `VITE_USE_MOCK_API` to `false` after implementing the FastAPI contract. The current adapters suggest endpoints for list and write operations, authentication, search, investigation, entities, relationships, and timeline. Confirm pagination, resource schemas, validation, and error formats before connecting a live deployment.

The backend must own authentication, permissions, tenant and case scoping, upload jobs, one-way audit storage, original evidence custody, indexing, and evidence-linked model output. Configure credentials, model keys, PostgreSQL, pgvector, and LangChain on the backend.

The cases are set in Visakhapatnam, Hyderabad, Kolkata, Kochi, and Pune. Fixture locations use public landmarks. Phone identifiers use masked +91 numbers that stay consistent across call, message, and contact records. Original timestamps use IST (+05:30), and normalized timestamps use UTC.
