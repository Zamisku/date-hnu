# pm-platform Opaque-Box E2E Test Suite

Independent black-box / opaque-box end-to-end test suite for `pm-platform` exercising the live HTTP API (`/api/*`), Socket.IO WebSocket gateway (`/socket.io`), and Vite frontend/proxy (`WEB_URL`) using only external contracts.

Zero imports from `apps/api` or `apps/web`.

## Directory Layout

- `src/` — Shared E2E harness (`config.ts`, `contracts.ts`, `http.ts`, `ws.ts`, `fixtures.ts`, `preflight.ts`)
- `self/` — Offline harness self-tests using ephemeral `127.0.0.1:0` HTTP/Socket.IO servers (no Docker, DB, or ports `3000`/`5173` required)
- `specs/tier1-2/` — Feature-level happy path (Tier 1) and boundary/authz/error (Tier 2) E2E specs (`f01`–`f14`, 170 tests across 14 files)
- `specs/tier3/` — Cross-feature pairwise interaction specs (`cross-feature-collab`, `cross-feature-pm-workflow`, 16 tests across 2 files)
- `specs/tier4/` — Real-world multi-user workflow scenarios & web proxy health checks (`scenarios-team-lifecycle`, `web-proxy-health`, 10 checks across 7 scenarios in 2 files)

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `API_BASE_URL` | `http://localhost:3000/api` | Backend REST API base URL |
| `WS_URL` | `http://localhost:3000` | Backend Socket.IO server URL |
| `WEB_URL` | `http://localhost:5173` | Frontend dev/preview URL (probed when set or required) |
| `ADMIN_USERNAME` | `admin` | Seeded admin username |
| `ADMIN_PASSWORD` | `Admin@123456` | Seeded admin password |
| `E2E_TIMEOUT_MS` | `15000` | Default per-request HTTP/WS timeout in ms |

## Commands

```bash
cd e2e
npm install
npm run check       # typecheck + offline self-tests + live spec discovery
npm run typecheck   # tsc --noEmit
npm run test:self   # run offline harness self-tests only
npm run test:list   # list live E2E specs without executing them
npm test            # execute live E2E specs against running stack
```
