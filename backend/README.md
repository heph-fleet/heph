# Backend — HEPH Facilitator & API

HEPH backend: Hono + Bun + Drizzle ORM + PostgreSQL. The runtime is **Bun**,
with code kept Node-compatible ([ADR-005](../docs/plans/decisions/ADR-005-backend-runtime-bun.md)).
Ponder runs as a separate Node.js 22 process in the same container
([ADR-006](../docs/plans/decisions/ADR-006-deployment-topology.md)).

## Current Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /health` | Liveness, does not touch the database |
| `GET /ready` | Readiness: DB connection + `app` schema (and `ponder` when `RUN_INDEXER=true`) |

## Running Locally

```bash
# 1. PostgreSQL 16 (host port 5433)
docker compose up -d postgres

# 2. Configuration
cp backend/.env.example backend/.env

# 3. Backend
bun run dev:backend

# 4. Check
curl http://localhost:3000/health
curl http://localhost:3000/ready
```

Host port `5433` is used to avoid clashing with Windows PostgreSQL on
`5432`. Change `DATABASE_URL` if you use another instance.

## Database

| Schema | Owner | Backend access |
|---|---|---|
| `app` | Backend (Drizzle) | Read/write |
| `ponder` | Ponder | Read-only from backend code |

```bash
bun run --cwd backend db:generate   # generate migrations from src/db/schema
bun run --cwd backend db:migrate    # apply to the app schema
bun run --cwd backend db:check      # validate migrations
bun run --cwd backend db:studio     # inspect
```

The `app` schema is created automatically when the backend starts. The `ponder` schema is created by
`infra/postgres/init/001-schemas.sql` locally; on Railway, run the same SQL
before the first deploy.

## Queue

`pg-boss` is used for PostgreSQL-based jobs, without Redis. Bun compatibility
has been tested:

```bash
bun run --cwd backend queue:spike
```

## Structure

```text
backend/
├── src/
│   ├── app.ts            # Hono app, CORS, /health, /ready
│   ├── index.ts          # Bun entry, graceful shutdown
│   └── db/
│       ├── connection.ts # pool, checkDatabase, ensureSchemas
│       ├── schema/       # Drizzle tables (still empty)
│       └── migrations/   # drizzle-kit output
├── scripts/
│   └── pg-boss-spike.ts
└── drizzle.config.ts
```

The backend **does not** hold machine/operator private keys and does not store user
funds.
