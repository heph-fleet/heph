# Backend — HEPH Facilitator & API

HEPH backend: Hono + Bun + Drizzle ORM + PostgreSQL. The runtime is **Bun**,
with code kept Node-compatible ([ADR-005](../docs/plans/decisions/ADR-005-backend-runtime-bun.md)).
Ponder runs as a separate Node.js 22 process in the same container
([ADR-006](../docs/plans/decisions/ADR-006-deployment-topology.md)).

## Service Architecture & Endpoints

The backend exposes REST APIs and HTTP 402 Facilitator services:

| Endpoint Group | Paths | Purpose |
|---|---|---|
| **Health & Readiness** | `GET /health`, `GET /ready` | Liveness and database/Ponder readiness |
| **Authentication** | `GET /api/auth/nonce`<br>`POST /api/auth/verify`<br>`GET /api/auth/session`<br>`POST /api/auth/logout` | SIWE (EIP-4361) multi-domain session authentication |
| **Facilitator (HTTP 402)** | `POST /api/facilitator/settle`<br>`POST /api/facilitator/verify`<br>`GET /api/facilitator/config`<br>`POST /api/facilitator/tokens/verify` | M2M machine payment rail (ERC-4337 & EIP-3009 fail-closed) |
| **Machines & Telemetry** | `GET /api/machines`<br>`GET /api/machines/:machineId`<br>`GET /api/machines/:machineId/activity` | Machine registry, status, and on-chain activity feed |
| **Machine Passport** | `GET /api/passport`<br>`GET /api/passport/:id`<br>`GET /api/passport/:id/metadata`<br>`GET /api/passport/:id/og-image` | Passport metadata, verification records, & dynamic OG images |
| **Campaign & Leaderboard** | `POST /api/campaign/submit`<br>`GET /api/campaign/leaderboard`<br>`/api/campaign/admin/*` | Operator campaign submission & leaderboard rankings |
| **Fleet Pro & Billing** | `GET /api/fleet/summary`<br>`GET /api/fleet/billing` | Fleet aggregations, cap utilization, and billing records |
| **Pilot Onboarding** | `POST /api/pilot/apply`<br>`GET /api/pilot/applications` | Hardware pilot onboarding applications |

## Running Locally

```bash
# 1. PostgreSQL 16 (host port 5433)
docker compose up -d postgres

# 2. Configuration
cp backend/.env.example backend/.env

# 3. Backend development server
bun run dev:backend

# 4. Check status
curl http://localhost:3000/health
curl http://localhost:3000/ready
```

Host port `5433` is used to avoid clashing with local PostgreSQL on `5432`. Change `DATABASE_URL` if you use another instance.

## Database & Schemas

| Schema | Owner | Backend access |
|---|---|---|
| `app` | Backend (Drizzle) | Read/write (machines, sessions, pilots, campaigns, passports, settlements) |
| `ponder` | Ponder | Read-only from backend code |

```bash
bun run --cwd backend db:generate   # generate migrations from src/db/schema
bun run --cwd backend db:migrate    # apply to the app schema
bun run --cwd backend db:check      # validate migrations
bun run --cwd backend db:studio     # inspect database via Drizzle Studio
```

The `app` schema is created automatically when the backend starts.

## Quality & Automated Tests

Verified with **130 automated tests across 9 test files** (502 assertions):
- `backend-api.test.ts` — Core API endpoints & health checks
- `facilitator-api.test.ts` — HTTP 402 Facilitator payment flows
- `auth-siwe.test.ts` — SIWE authentication & session verification
- `machine-passport.test.ts` — Passport endpoints, metadata, & schemas
- `campaign-leaderboard.test.ts` — Campaign submissions & leaderboards
- `payment-rails.test.ts` — Payment rails, fail-closed handling, gas pre-checks
- `effective-tier.test.ts` — Forge dynamic tier calculations
- `pilot-applications.test.ts` — Pilot application persistence
- `db-connection.test.ts` — Database resilience & schema isolation

```bash
bun run test:backend
```

The backend **does not** hold machine/operator private keys and does not store user funds.
