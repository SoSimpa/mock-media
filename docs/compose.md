# Docker Compose (PR C)

One-command local stack: **Next.js web** + **Dagster** (webserver + daemon) sharing SQLite and warehouse volumes.

## Quick start

```bash
# Optional: set a real JWT secret (≥32 chars). Compose has a documented dev default.
# export JWT_SECRET="$(openssl rand -base64 48)"

docker compose up --build
```

| Service | URL | Role |
|---|---|---|
| `web` | http://localhost:3000 | Mock Media app (`next start`) |
| `pipeline` | http://localhost:3001 | Dagster UI + daemon |

Named volumes: `mm_data` (SQLite), `mm_warehouse` (DuckDB + Parquet), `mm_uploads`, `mm_dagster` (`DAGSTER_HOME`). The web entrypoint chowns volume mounts to the `node` user so SQLite is writable. **Never commit** volume contents or host `data/` / `warehouse/` / `uploads/`.

## Seeding

1. **Demo users / posts** — on first request, `lib/db.ts` applies `db/schema.sql` + `db/seed.sql` when `DATABASE_PATH` is empty. Demo password: `password123` (see README).
2. **Synthetic view events** (optional teaching data):

   ```bash
   # After web is healthy (needs Node/tsx in the web image):
   docker compose exec web npx tsx scripts/seed-view-events.ts --count=5000
   docker compose exec pipeline mm-etl-views
   docker compose exec pipeline mm-dq-views
   docker compose exec pipeline mm-warehouse --full-rebuild
   docker compose exec pipeline mm-etl-interest
   ```

3. Or materialize the Dagster job `mock_media_daily` in the UI after views exist.

Reset volumes:

```bash
docker compose down -v
```

## Images

| File | Image |
|---|---|
| `Dockerfile.web` | Node 22 + `better-sqlite3` native build → `next start` |
| `Dockerfile.pipeline` | Python 3.12 + uv sync of `pipeline/` → `dagster-daemon` + `dagster-webserver` |

Entrypoint: `scripts/docker-pipeline-entrypoint.sh`.

## Without Docker

Host workflow stays the same: `npm run dev` + `npm run dagster:dev` (see [`pipeline.md`](pipeline.md)).
