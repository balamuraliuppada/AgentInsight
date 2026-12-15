# AgentInsight datasets

Use Node.js 20 or newer. The generator has no npm dependencies. ZIP exports require Python 3 on PATH or an executable specified by `AGENTINSIGHT_PYTHON`.

Run `npm test` from this directory to exercise the generator and export formats. The canonical demo fixtures remain in [frontend/src/mocks/dataset.js](../frontend/src/mocks/dataset.js), which the generator reads. This keeps the frontend deployable on its own and avoids duplicate fixture data. Historical CSV snapshots live in [samples/csv](samples/csv).

Existing generated corpora and case reports are under `datasets/generated-dataset/` when present locally. These files are Git-ignored. The separately exported local case-wise research results are under `datasets/.qa/case-wise-research/`.

## Generate a synthetic dataset

From `datasets`, run the generator with the bundled demo defaults or pass a seed, case count and activity multiplier.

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

## Case-wise forensic reports

Run these commands from `datasets`. Case-wise mode uses the existing dataset generator and writes one independent package per generated case. The default exports five ZIPs to `generated-dataset/case-wise`. To choose a larger corpus, pass one of the four `--size` presets. The output directory must be new, so use `--out` to generate another run alongside the existing reports.

```powershell
npm run dataset:generate -- --case-wise
npm run dataset:generate -- --case-wise --size 1000 --seed 42 --out generated-dataset/agency-reports
npm run dataset:generate -- --case-wise --size 1000 --seed 42 --formats zip,json,xml,csv --out generated-dataset/agency-reports-with-tables --research-out generated-dataset/agency-research
```

```text
generated-dataset/
  verified-1k/
  verified-10k/
  verified-100k/
  verified-500k/
  case-wise/
    CASE-001-Financial-Fraud.zip
    CASE-002-Phishing.zip
    CASE-003-Harassment.zip
    CASE-004-Data-Leakage.zip
    CASE-005-Normal-Activity.zip
    ...
```

Each archive has five files at its root.

| File | Contents |
| --- | --- |
| `manifest.json` | Case ID, seed, schema version, record counts, counts by evidence type, simulated source-to-device mappings and SHA-256 hashes of the four payload files. Includes `synthetic: true` and `compatibleWithUFDR: false`. |
| `case.json` | One case with its original ID, title, category, description, city and dates. |
| `devices.json` | Local device IDs, owner IDs, manufacturer, model, operating system and version. |
| `participants.json` | Local participant IDs, fictional names, masked numbers and addresses under `example.org`. |
| `evidence.json` | Records scoped to the case and its devices and participants. Keeps the matching generator preset's evidence IDs, original record IDs and simulated source filenames. |

When selected, standalone formats are grouped under the corresponding archive stem. `extraction-report.json` contains the manifest metadata and four payloads. `forensic-report.xml` contains the same records in named tables. The CSV option writes one file per payload table and JSON-encodes nested fields. Each standalone directory has a manifest for its files. ZIP requires Python 3.

Case mode adds threaded conversations, case-specific correspondence and realistic device and application metadata. It also recomputes and validates ground truth against the enriched records. Use `--research-out` to save the matching questions, answers and relevance labels in a separate directory. Use the research files from the same generation run when evaluating case reports. The existing bulk corpora and their evaluations retain their original content.

For an upload demonstration, open **Case Management**, create or select the target case, then open **Evidence Upload** and select that case before attaching its ZIP, standalone JSON or XML. Use the report's `case.json` to identify the intended case. Upload only packages for the selected case. The current frontend simulates processing and does not parse the package, enforce the embedded case ID, or ingest its records. These reports are artificially generated and use an AgentInsight format without Cellebrite UFDR compatibility.

