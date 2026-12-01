# QueueLess — Project Status

Living log of implementation progress. Updated at the end of each phase.

## Plan

| Phase | Scope | Status |
|---|---|---|
| 0 | Environment inspection, repo skeleton, design system | Done |
| 1 | Backend: models, migrations, auth, queues, counters, tokens, public API, analytics | Done |
| 2 | Backend tests: unit, integration, concurrency | Done (49 passing) |
| 3 | Frontend: design system, all 11 screens | Done |
| 4 | Playwright journeys + responsive screenshots | Mostly done (see open items) |
| 5 | Docker, Vercel config, README, final verification | Pending |

## Key decisions

- **Monorepo**: `backend/` (FastAPI) and `frontend/` (Vite + React). Each deploys as its own Vercel project; the frontend rewrites `/api/*` to the backend so auth cookies stay first-party.
- **Auth**: Argon2id password hashing, HS256 JWT in an `HttpOnly; SameSite=Lax` cookie, plus a required `X-Requested-With` header on unsafe methods as CSRF defence. `Authorization: Bearer` is also accepted for API clients.
- **Concurrency**: queue row `SELECT … FOR UPDATE` serialises token numbering; `FOR UPDATE SKIP LOCKED` lets counters pull distinct FIFO tokens in parallel; a partial unique index guarantees one active token per counter.
- **Live updates**: adaptive polling (fast when your turn is near, slow when the tab is hidden, backoff on errors). No WebSockets or workers.
- **Rate limiting**: Postgres-backed fixed window (works across serverless instances).
- **Public token access**: 256-bit random secret per token, stored as SHA-256 hash, carried in the URL fragment (never sent in request lines / logs).

## Assumptions (no product interview was run; inferred from the brief)

- One organization per staff account in the UI (schema supports memberships for more).
- Token numbers reset each service day per queue (e.g. `A-001`).
- Closing a queue cancels its remaining waiting tokens; pausing only stops new joins.

## Log

- 2026-12-01 — Phase 0 complete. Docker Desktop, Node 24, Python 3.13, uv available.
- 2026-12-01 — Backend, tests, frontend done. Playwright: 4/4 journeys pass; screenshot suite 6/7
  (mobile staff screens overflow horizontally, caught by stricter check).

## Open items

1. Mobile staff screen horizontal overflow (dashboard tables) — `e2e/screens.spec.ts` fails at mobile.
2. Frontend Dockerfile + `frontend/vercel.json` (SPA fallback + `/api/*` rewrite to backend).
3. README (architecture + ER diagram, API, setup, deploy, concurrency, measured results).
4. Re-run full verification (ruff, mypy, pytest, tsc, lint, build, Playwright) and record results.
5. Nothing has been pushed; no git remote is configured (another person will push).
