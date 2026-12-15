# AgentInsight

AgentInsight is a B.Tech CSE project for case-based digital forensic analysis. The React app demonstrates investigation workflows using synthetic data. The dataset generator produces reproducible bulk corpora, evaluation sets and case-wise extraction reports.

| Path | Purpose |
| --- | --- |
| [frontend/](frontend/README.md) | React and Vite app, API adapters, browser fixtures and frontend tests. Keep `frontend` as the deployment root. |
| [datasets/](datasets/README.md) | Generator, export scripts, generator tests and CSV samples. Local exports live in `datasets/generated-dataset/`. |
| [docs/](docs/FRONTEND_PROGRESS.md) | Phase progress and verification records. |
| [backend/](backend/README.md) | PostgreSQL schema, Alembic migrations, dataset import tools and database tests. |

Run these commands from the repository root with Node.js 20 or newer.

```powershell
npm --prefix frontend ci
npm --prefix frontend run dev
```

Use the [frontend README](frontend/README.md) for demo credentials, local configuration and deployment details. Verify the frontend with `npm --prefix frontend run lint`, `npm --prefix frontend test` and `npm --prefix frontend run build`.

The dataset generator has no npm dependencies. Run `npm --prefix datasets test` to verify it. Generate a small sample in a new output directory with the following command.

```powershell
npm --prefix datasets run dataset:generate -- --cases 1 --scale 1 --out generated-dataset/sample
```

Generator paths are relative to `datasets/` when invoked this way. ZIP exports require Python 3. See the [datasets README](datasets/README.md) for formats, presets, and case upload instructions.

Configure `backend/.env` using the [backend guide](backend/README.md), then start PostgreSQL and FastAPI from the repository root.

```powershell
docker compose up -d --build
```

The backend applies migrations automatically. Open [Swagger UI](http://127.0.0.1:8000/docs) once the backend is healthy.
