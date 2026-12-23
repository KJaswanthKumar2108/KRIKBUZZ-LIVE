# Krikbuzz Live

**Every Ball. Every Fan. Every Insight.**

Krikbuzz Live is a production-minded, AI-powered, real-time cricket match centre built for **AccioJob India AI Open — Round 2**.

## Problem Statement
Real-time sports experiences fail when live feeds drop deliveries on flaky mobile networks, duplicate events during reconnects, block delivery pipelines on slow LLM calls, or let generative AI fabricate match statistics.

## Solution Overview
Krikbuzz Live separates **authoritative transactional state** (PostgreSQL + pure TypeScript cricket scoring engine) from **real-time distribution** (Transactional Outbox + Redis Pub/Sub + native WebSockets) and **bounded, grounded AI** (Groq API with deterministic fallbacks).

## Key Features
- **Always-Live Demo Match (`demo`)**: Continuous T20 match simulator with PostgreSQL advisory locking (`pg_try_advisory_lock`) so sequences (`seq`) increase monotonically across restarts and multiple API instances.
- **Gap-Free WebSocket Reconnection**: Subscribe-and-buffer before PostgreSQL replay (`since=<seq>`), per-connection cursor deduplication, and client-side IndexedDB persistence.
- **Over Predictions & Live Leaderboard**: Transactional over-start locking, duplicate prevention (`(user_id, match_id, innings, over_number)`), idempotent scoring (`10` exact / `3` adjacent / `0` miss), deterministic tie-breaking.
- **Moderated Fan Chat**: 5 messages / 10s rate limiting (Redis-backed with memory fallback) + hybrid deterministic & Groq LLM moderation (`HTTP 422` on abusive content).
- **Asynchronous AI Commentary**: Bounded queue + worker concurrency; never blocks the live ball feed; deterministic templates on Groq outage.
- **Grounded Ask the Match**: Controlled query registry + parameterised PostgreSQL queries; honest refusal (`insufficient_data` / `unsupported_question`) when data is unavailable.
- **Smart Match Alerts (Web Push)**: Configurable VAPID Web Push alerts for wickets, sixes, fours, 50/100 milestones, over completions, innings breaks, and match results with PostgreSQL preference persistence and `alert_deliveries` idempotency.
- **Krikbuzz AI Match Companion**: Context-aware tactical Q&A and match summaries grounded strictly in live PostgreSQL state and MatchPulse AI ([docs/AI_MATCH_COMPANION.md](docs/AI_MATCH_COMPANION.md)).
- **Krikbuzz XI Studio & Fan Arena**: Validated fantasy XI builder ([docs/XI_STUDIO.md](docs/XI_STUDIO.md)) and real-time Fan Arena with reactions, polls, badges, and unified leaderboard ([docs/FAN_ARENA.md](docs/FAN_ARENA.md)).
- **PWA & Offline Scorecard**: Workbox service worker + IndexedDB snapshot persistence with explicit `LIVE | RECONNECTING | CATCHING_UP | OFFLINE` states.

## Architecture Diagram

```
[Demo Simulator] --(pg_try_advisory_lock)--> [PostgreSQL Transaction]
                                                  |-- balls (match_id, seq)
                                                  |-- match_state (engine_state)
                                                  |-- prediction_results (idempotent)
                                                  |-- event_outbox
                                                  v
                                          [Outbox Publisher] --> [Redis Pub/Sub]
                                                  |                    |
                                                  v                    v
                                      [Commentary Worker]      [WebSocket Server /ws]
                                        (Groq / Fallback)        (Subscribe -> Replay -> Flush -> Live)
```

## Technology Stack
- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Zustand, TanStack Query, React Router, Recharts, React Hook Form + Zod, Workbox (`vite-plugin-pwa`), IndexedDB (`idb`), Lucide React.
- **Backend**: Node.js, TypeScript, Fastify, `ws`, Zod, JWT (`jsonwebtoken`), `bcryptjs`, Drizzle ORM, PostgreSQL, Redis (`ioredis`), Pino.
- **AI**: Groq Chat Completions API (configurable `GROQ_API_KEY` & `GROQ_MODEL`) with deterministic fallbacks.

## Local Installation & Environment Setup

1. **Copy environment file**:
   ```bash
   cp .env.example .env
   ```
2. **Start PostgreSQL & Redis** (via Docker Compose):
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

## Test Commands
```bash
npm run typecheck          # TypeScript checks across all 4 workspaces
npm run test:unit          # Cricket engine, prediction scoring, moderation, Ask the Match classifier
npm run test:contract      # API contract & RBAC tests (requires PostgreSQL)
npm run test:integration   # WebSocket gap-free replay race condition test (requires PostgreSQL)
npm run test:load          # 50-client WebSocket load & reconnect test (requires running API)
```

## Documentation
- [Architecture](docs/ARCHITECTURE.md)
- [API Reference](docs/API.md)
- [Database Schema](docs/DATABASE.md)
- [AI Design & Guardrails](docs/AI_DESIGN.md)
- [WebSocket Protocol & Reconnection](docs/WEBSOCKET_PROTOCOL.md)
- [Scaling to 100,000 Users](docs/SCALING.md)
- [Testing & Verification](docs/TESTING.md)

## Deployment
- **Frontend (Vercel)**: Root `apps/web`, `vercel.json` included. Set `VITE_API_URL` (`https://...`) and `VITE_WS_URL` (`wss://...`).
- **Backend (Railway)**: Dockerfile at `apps/api/Dockerfile`, `railway.toml` included. Set `NODE_ENV=production`, `DATABASE_URL` (Neon), `REDIS_URL` (Upstash), `JWT_SECRET`, `FRONTEND_ORIGIN`, `GROQ_API_KEY`, `GROQ_MODEL`.

## Demo Match & Limitations
- Match `demo` is an always-live simulated T20 fixture (`Mumbai Mavericks vs Bengaluru Blasters`) that loops continuously across innings while preserving monotonically increasing `seq`. It is explicitly labeled as a demo match.
- When `REDIS_URL` is omitted or unreachable in development, the API falls back to in-process Pub/Sub and rate limiting and reports `Fallback Mode` in `/api/admin/diagnostics`. Multi-instance fan-out requires Redis.
- When `GROQ_API_KEY` is omitted, AI commentary, innings summaries, and Ask the Match use deterministic templates/facts and log `fallbackUsed: true` in `ai_audit_logs`.
