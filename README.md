# Krikbuzz Live

**Every Ball. Every Fan. Every Insight.**

Krikbuzz Live is a production-minded, AI-powered, real-time cricket match centre built for **AccioJob India AI Open — Round 2**.

## Problem Statement
Real-time sports experiences fail when live feeds drop deliveries on flaky mobile networks, duplicate events during reconnects, block delivery pipelines on slow LLM calls, or let generative AI fabricate match statistics.

## Solution Overview
Krikbuzz Live separates **authoritative transactional state** (PostgreSQL + pure TypeScript cricket scoring engine) from **real-time distribution** (Transactional Outbox + Redis Pub/Sub + native WebSockets) and **bounded, grounded AI** (Google Gemini primary, Groq secondary fallback, and deterministic fallbacks).

---

## Feature Status

| Feature | Status | Data Source & Notes |
| --- | --- | --- |
| Always-Live Demo Match (`demo`) | **Active** | Simulated T20 (`SIMULATOR` via PostgreSQL advisory lock) |
| Gap-Free WebSocket Replay & Offline PWA | **Active** | Subscribe-before-replay (`since=<seq>`), IndexedDB, Workbox |
| Over Predictions & Live Leaderboard | **Active** | Transactional over-start locks & idempotent scoring |
| Moderated Fan Chat | **Active** | Redis/in-memory rate limit (5 msg / 10s) + hybrid moderation |
| MatchPulse AI (Win Probability & Momentum) | **Active** | Deterministic engine computed from persisted deliveries |
| AI Match Companion & Ask the Match | **Active** | Grounded in PostgreSQL context; Gemini primary, Groq fallback |
| Asynchronous AI Commentary & Innings Summaries | **Active** | Bounded workers; deterministic fallback on provider outage |
| Krikbuzz XI Studio & Fan Arena | **Active** | Rule-validated fantasy XI builder, reactions, polls, badges |
| Smart Match Alerts (Web Push) | **Active** | VAPID Web Push with `alert_deliveries` idempotency |
| Real-World Cricket Data (SportScore v1) | **Disabled by default** | Feature-flagged (`REAL_CRICKET_DATA_ENABLED=false`) in production |

---

## Key Features
- **Always-Live Demo Match (`demo`)**: Continuous T20 match simulator with PostgreSQL advisory locking (`pg_try_advisory_lock`) so sequences (`seq`) increase monotonically across restarts and multiple API instances.
- **Gap-Free WebSocket Reconnection**: Subscribe-and-buffer before PostgreSQL replay (`since=<seq>`), per-connection cursor deduplication, and client-side IndexedDB persistence.
- **Over Predictions & Live Leaderboard**: Transactional over-start locking, duplicate prevention (`(user_id, match_id, innings, over_number)`), idempotent scoring (`10` exact / `3` adjacent / `0` miss), and deterministic tie-breaking.
- **Moderated Fan Chat**: 5 messages / 10s rate limiting (Redis-backed with memory fallback) plus hybrid deterministic & LLM moderation (`HTTP 422` on abusive content).
- **MatchPulse AI**: Explainable win probability and rolling momentum computed deterministically from committed deliveries ([docs/MATCHPULSE_AI.md](docs/MATCHPULSE_AI.md)).
- **Krikbuzz AI Match Companion & Grounded Ask the Match**: Context-aware tactical Q&A and match summaries grounded strictly in live PostgreSQL state, refusing unsupported questions (`insufficient_data` / `unsupported_question`) ([docs/AI_MATCH_COMPANION.md](docs/AI_MATCH_COMPANION.md)).
- **Smart Match Alerts (Web Push)**: Configurable VAPID Web Push alerts for wickets, boundaries, milestones, over completions, innings breaks, and match results ([docs/SMART_MATCH_ALERTS.md](docs/SMART_MATCH_ALERTS.md)).
- **Krikbuzz XI Studio & Fan Arena**: Validated fantasy XI builder ([docs/XI_STUDIO.md](docs/XI_STUDIO.md)) and real-time Fan Arena with reactions, polls, badges, and community leaderboard ([docs/FAN_ARENA.md](docs/FAN_ARENA.md)).
- **PWA & Offline Scorecard**: Workbox service worker + IndexedDB snapshot persistence with explicit `LIVE | RECONNECTING | CATCHING_UP | OFFLINE` states.

---

## AI Architecture & Guardrails
- **Primary & Fallback Providers**: **Google Gemini** (`@google/genai`, configured via `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_MODEL`) is the primary provider. **Groq** (`AI_FALLBACK_PROVIDER=groq`, `GROQ_API_KEY`, `GROQ_MODEL`) serves as the secondary fallback for user-facing Priority 1 requests (`companion`, `ask_match`) and `innings_summary` when Gemini encounters transient errors (`timeout`, `rate_limited`, `provider_5xx`). Auth (`401`/`403`) and invalid request (`400`) errors never fall back.
- **Non-Blocking Live Feed**: Ball persistence, score updates, predictions, and WebSocket broadcasts never wait on LLM calls. Commentary runs asynchronously in a bounded worker (`AI_COMMENTARY_MIN_INTERVAL_MS=30000`) and skips Groq fallback on Priority 2+ commentary, using deterministic templates (`buildFallbackCommentary`) directly so background commentary never drains P1 user-facing quota.
- **Distributed Coordination & Circuit Breakers**: Separate Redis-backed `AiCoordinator` namespaces (`ai:gemini` and `ai:groq`) enforce rolling RPM/TPM budgets, single-reservation retries with `Retry-After` / deadline guards, and half-open P1 probing.
- **Strict Grounding**: Ask the Match and AI Companion pass verified PostgreSQL match state and recent deliveries in structured prompts; all outputs are schema-validated and logged in `ai_audit_logs`.

---

## Judge Testing Instructions

- **Live Frontend**: [https://krikbuzz-live-pb6v.vercel.app](https://krikbuzz-live-pb6v.vercel.app)
- **Live Backend API**: [https://krikbuzz-live-api1.onrender.com](https://krikbuzz-live-api1.onrender.com)
  - Health check: `GET https://krikbuzz-live-api1.onrender.com/api/health` (`{"status":"ok"}`)
  - Live demo match list: `GET https://krikbuzz-live-api1.onrender.com/api/matches`
  - Live demo match detail: `GET https://krikbuzz-live-api1.onrender.com/api/matches/demo`
- **Recommended Judge Flow**:
  1. Open the live frontend and watch the **Demo T20 (`demo`)** scoreboard, ball-by-ball feed, and **MatchPulse AI** update every ~2.5s over WebSockets.
  2. Create a fan account on `/signup` (any email + password `>= 8` characters; no pre-seeded public demo password is required) to unlock **Over Predictions**, **Fan Chat**, **AI Match Companion** (`/companion`), **Ask the Match** (`/ask`), **XI Studio** (`/fantasy`), **Fan Arena** (`/arena`), and **Smart Match Alerts** (`/alerts`).
  3. Toggle **Daylight / Floodlight / System** themes or test offline resilience via browser DevTools offline mode.
  *(Note: `/api/admin/diagnostics` requires an `admin` role user configured via `ADMIN_EMAIL` / `ADMIN_PASSWORD` on the server.)*

---

## Technology Stack
- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Zustand, TanStack Query, React Router, Recharts, React Hook Form + Zod, Workbox (`vite-plugin-pwa`), IndexedDB (`idb`), Lucide React.
- **Backend**: Node.js (`>=20`), TypeScript, Fastify, `ws`, Zod, JWT (`jsonwebtoken`), `bcryptjs`, Drizzle ORM, PostgreSQL, Redis (`ioredis`), Pino, `web-push`.
- **AI**: Google Gemini (`@google/genai`) primary + Groq Chat Completions API fallback, coordinated via Redis Lua scripts and deterministic fallbacks.

---

## Local Installation & Environment Setup

1. **Copy environment template** (never commit `.env` or real secrets):
   ```bash
   cp .env.example .env
   ```
   Review [.env.example](.env.example) for required and optional variables (`DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `VAPID_*`, and `REAL_CRICKET_DATA_ENABLED=false`).
2. **Start PostgreSQL & Redis** (via Docker Compose or local services):
   ```bash
   docker compose up -d postgres redis
   ```
3. **Install dependencies & build shared packages**:
   ```bash
   npm install
   npm run build --workspace=@krikbuzz/shared
   npm run build --workspace=@krikbuzz/cricket-engine
   ```
4. **Run database migrations**:
   ```bash
   npm run db:migrate
   ```
5. **Start API & Frontend**:
   ```bash
   npm run dev:api
   npm run dev:web
   ```

---

## Test Commands
```bash
npm run typecheck          # TypeScript checks across all 4 workspaces
npm run build              # Production build across all 4 workspaces + PWA service worker
npm run test:unit          # Unit tests (cricket engine, scoring, AI coordinator, Gemini/Groq, real-cricket adapters)
npm run test:contract      # API contract & RBAC tests (requires PostgreSQL)
npm run test:integration   # DB, WebSocket replay, and Redis multi-instance tests (live Gemini/SportScore smoke tests are opt-in)
npm run test:load          # 50-client WebSocket load & reconnect test (requires running API)
```

---

## Production Deployment Architecture
- **Frontend (Vercel)**: Deployed from `apps/web` (`https://krikbuzz-live-pb6v.vercel.app`) with build-time `VITE_API_URL` (`https://...`) and `VITE_WS_URL` (`wss://...`).
- **Backend (Render)**: Fastify + WebSocket API (`https://krikbuzz-live-api1.onrender.com`) running migrations automatically on startup (`runMigrations()`). Configured with `NODE_ENV=production`, `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `FRONTEND_ORIGIN`, `AI_PROVIDER=gemini`, `AI_FALLBACK_PROVIDER=groq`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_THINKING_LEVEL`, `GROQ_API_KEY`, `GROQ_MODEL`, `VAPID_*`, and `REAL_CRICKET_DATA_ENABLED=false`.
- **Database (Neon PostgreSQL)**: Authoritative match, ball, prediction, chat, fantasy, and arena persistence.
- **Pub/Sub & Quota Coordination (Render Key Value / Redis)**: Multi-instance WebSocket fan-out, rate limiting, and distributed AI RPM/TPM/circuit-breaker coordination (with single-instance in-memory fallback if Redis is unreachable).

---

## Documentation
- [System Architecture](ARCHITECTURE.md) (and [Monorepo Overview](docs/ARCHITECTURE.md))
- [API Reference](docs/API.md)
- [Database Schema](docs/DATABASE.md)
- [AI Design & Guardrails](docs/AI_DESIGN.md)
- [AI Coordination & Rate Limiting](docs/AI_COORDINATION_AND_RATE_LIMITING.md)
- [WebSocket Protocol & Reconnection](docs/WEBSOCKET_PROTOCOL.md)
- [Scaling to 100,000 Users](docs/SCALING.md)
- [Testing & Verification](docs/TESTING.md)

---

## Demo Match & Limitations
- Match `demo` is an always-live simulated T20 fixture (`Mumbai Mavericks vs Bengaluru Blasters`, `dataSource: "SIMULATOR"`) that loops continuously across innings while preserving monotonically increasing `seq`. Real-world external cricket data (`REAL_CRICKET_DATA_ENABLED`) is disabled by default in production.
- When `REDIS_URL` is omitted or unreachable in development, the API falls back to in-process Pub/Sub and rate limiting and reports Redis as disconnected in `/api/admin/diagnostics`.
- When AI provider keys (`GEMINI_API_KEY`, `GROQ_API_KEY`) are omitted or circuits open under upstream pressure, commentary and innings summaries use deterministic fallbacks and log `fallbackUsed: true` in `ai_audit_logs`.
