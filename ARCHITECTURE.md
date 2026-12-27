# Krikbuzz Live — System Architecture

## 1. System Architecture Diagram

```mermaid
flowchart TD
  Client["React 18 + Vite PWA (Vercel)\nZustand + IndexedDB + Workbox"]
  WS["Native WebSocket Server (/ws)"]
  API["Fastify REST API (Render)"]
  Engine["@krikbuzz/cricket-engine\n(Pure Scoring & MatchPulse)"]
  Sim["Demo Simulator\n(pg_try_advisory_lock)"]
  Sync["RealMatchSyncService\n(Disabled by Default)"]
  PG[("Neon PostgreSQL\nAuthoritative State + Outbox")]
  Outbox["Outbox Publisher Worker"]
  Redis[("Render Key Value (Redis)\nPub/Sub + Rate Limits + AI Quotas")]
  Comm["Commentary & Innings Workers"]
  Alerts["Web Push Alert Worker"]
  Gemini["Google Gemini API\n(Primary AI Provider)"]
  Groq["Groq API\n(Secondary Fallback)"]

  Client <-->|"HTTPS REST + JWT"| API
  Client <-->|"WSS /ws?matchId=...&since=..."| WS
  API --> Engine
  API <--> PG
  Sim -->|"Lock & Apply Delivery"| Engine
  Sim -->|"Atomic TX: balls, match_state, outbox"| PG
  Sync -.->|"REAL_CRICKET_DATA_ENABLED=false"| PG
  PG -->|"Poll Unpublished"| Outbox
  Outbox -->|"Publish Events"| Redis
  Redis -->|"Fan-Out"| WS
  API -->|"Broadcast & Replay"| WS
  Sim -->|"Trigger Async"| Comm
  Sim -->|"Trigger Async"| Alerts
  Comm -->|"P2: Gemini -> Deterministic"| Gemini
  API -->|"P1: Gemini -> Groq"| Gemini
  Gemini -.->|"Transient P1 Failure"| Groq
  API <-->|"Distributed Quota & CB"| Redis
  Alerts -->|"VAPID Web Push"| Client
```

---

## 2. Workspace Responsibilities & Data Flow

Krikbuzz Live is an npm workspaces monorepo (`packages/*`, `apps/*`):

- **`packages/shared` (`@krikbuzz/shared`)**: Shared Zod schemas, TypeScript DTOs, prediction bucket rules, and discriminated WebSocket event schemas (`WsBallEvent`, `WsScoreUpdateEvent`, `WsCommentaryEvent`, `WsChatEvent`, `WsLeaderboardEvent`, `WsMatchPulseEvent`, and Fan Arena events).
- **`packages/cricket-engine` (`@krikbuzz/cricket-engine`)**: Pure, deterministic T20 scoring state machine (`applyDelivery`, `generateWeightedDelivery`, `computeMatchPulseSnapshot`, `formatOvers`) with zero database or network dependencies.
- **`apps/api` (`@krikbuzz/api`)**: Fastify HTTP API, native `ws` server, Drizzle ORM + PostgreSQL client, Redis Pub/Sub (`ioredis`), advisory-locked demo simulator, transactional outbox publisher, background AI/push workers, and feature-flagged `SportScoreProvider` adapter.
- **`apps/web` (`@krikbuzz/web`)**: React + Vite PWA with Zustand (`matchStore`, `authStore`), TanStack Query, IndexedDB (`offlineDb`), Workbox service worker (`sw.ts`), Recharts analytics, and Boundary Green Daylight/Floodlight theming.

---

## 3. Data Model (Drizzle / PostgreSQL)

Defined in [apps/api/src/database/schema.ts](apps/api/src/database/schema.ts):

- **Core Match & Delivery State**:
  - `matches`: Match metadata (`id`, `name`, `format`, `status`, `current_innings`, `current_over`, `current_legal_ball`) plus data-source isolation columns (`data_source` defaulting to `'SIMULATOR'`, `provider_name`, `provider_match_id`, `provider_attribution`, `has_ball_by_ball`, `last_synced_at`, `snapshot_hash`).
  - `match_state`: 1:1 with `matches` (`match_id` PK/FK), holding live score totals, striker/non-striker/bowler, `partnership` JSONB, and `engine_state` JSONB.
  - `balls`: Immutable committed deliveries with unique `(match_id, seq)` and `(match_id, innings, over_number)` indexes.
  - `commentary`: Per-ball commentary (`(match_id, ball_seq)` unique) tracking `source` (`'llm'` or `'fallback'`).
  - `event_outbox`: Transactional outbox (`event_type`, `match_id`, `aggregate_seq`, `payload`, `published_at`, `attempts`).
  - `innings_summaries`: Persisted completed innings summaries (`(match_id, innings)` unique).
- **Users, Predictions & Chat**:
  - `users`: `id`, `name`, `email` (unique), `password_hash` (bcrypt), `role` (`'fan' | 'admin'`).
  - `predictions` & `prediction_results`: Enforces one prediction per `(user_id, match_id, innings, over_number)` and idempotent over scoring per `(match_id, innings, over_number)`.
  - `chat_messages`: Fan messages with `moderation_status`.
- **AI, Alerts, Fantasy & Fan Arena**:
  - `ai_audit_logs`: Records provider latency, status, and `fallback_used` metadata without logging secrets.
  - `notification_preferences`, `match_alert_subscriptions`, `push_subscriptions`, `alert_deliveries` (unique `event_key` for push deduplication).
  - `fantasy_teams`: Validated XI selections (`player_ids`, `captain_id`, `vice_captain_id`, `rule_version`).
  - `match_reactions`, `match_polls`, `match_poll_options`, `match_poll_votes`, `fan_activity`, `fan_engagement_ledger` (unique `idempotency_key`), `fan_badges`, `fan_reports`.

---

## 4. WebSocket Event Delivery & Reconnect/Replay Sequence

1. **Subscribe First**: On `/ws?matchId=<id>&since=<seq>`, `MatchWebSocketServer` ([apps/api/src/websocket/server.ts](apps/api/src/websocket/server.ts)) subscribes to the Redis/in-memory match channel *before* querying PostgreSQL, buffering incoming live events (`replaying = true`).
2. **Replay**: Queries `balls` joined with `commentary` where `seq > since` in ascending `seq` order and sends them to the client.
3. **Flush & Deduplicate**: Flushes buffered events using per-connection `cursorSeq` (`event.seq <= cursorSeq` dropped) and transitions to live streaming.
4. **Snapshot Separation**: Snapshot-only real matches emit `WsScoreUpdateEvent` (`type: 'score_update'`) rather than fabricated `WsBallEvent`s, leaving `seq` replay untouched.
5. **Client Recovery**: `MatchWsManager` ([apps/web/src/services/wsManager.ts](apps/web/src/services/wsManager.ts)) hydrates from IndexedDB offline cache first, detects sequence gaps (`event.seq > lastAppliedSeq + 1`), fetches `/api/matches/:id/balls?since=...`, and uses exponential backoff on reconnect.

---

## 5. Prediction & Leaderboard Scoring Flow

1. Authenticated fans submit predictions (`0-5`, `6-10`, or `11+` runs) for an upcoming over.
2. Backend validates against live `match_state` so predictions for started/completed overs are locked transactionally, and unique index `predictions_user_match_innings_over_unique_idx` prevents duplicates.
3. When `commitDelivery` completes an over, `scoreCompletedOverPredictions` inserts into `prediction_results` (`ON CONFLICT DO NOTHING`) inside the same PostgreSQL transaction and awards `10` (exact), `3` (adjacent), or `0` (miss) points before emitting a `leaderboard` event.

---

## 6. AI Architecture, Provider Fallback & Reliability Controls

- **Provider Selection ([ai.ts](apps/api/src/services/ai.ts), [ai-provider.ts](apps/api/src/services/ai-provider.ts))**:
  - Primary: `GeminiProvider` (`@google/genai`, configurable `GEMINI_MODEL`, `GEMINI_THINKING_LEVEL`).
  - Secondary Fallback: `GroqProvider` (configurable `GROQ_MODEL`) for Priority 1 user-facing operations (`companion`, `ask_match`) and `innings_summary` when Gemini encounters transient failures (`timeout`, `rate_limited`, `provider_5xx`, `coordinator_skipped`).
  - Non-Fallback Errors: `auth_error` (`401`/`403`) and `bad_request` (`400`) never trigger fallback.
  - Background Commentary Protection: Priority `>= 2` `commentary` skips Groq fallback and uses deterministic `buildFallbackCommentary` directly so background commentary never consumes Groq's P1 fallback quota.
- **Distributed Coordination ([ai-coordinator.ts](apps/api/src/services/ai-coordinator.ts))**:
  - Separate Redis namespaces (`ai:gemini` and `ai:groq`) enforce atomic Lua rolling-window RPM/TPM limits with P1 reservations.
  - Both `GeminiProvider` and `callGroq` execute bounded retries inside a **single** `coordinator.execute(...)` reservation (no double-charging RPM/TPM), respecting `Retry-After` and caller deadlines (`commentary`: `8000ms`, `moderation`: `7000ms`, `ask_match`: `10000ms`, `companion`: `8000ms`, `innings_summary`: `6000ms`).
  - Half-open recovery admits at most one distributed P1 probe every `3000ms` (`SET <prefix>:cb:probe '1' PX 3000 NX`) while blocking P2/P3 traffic until `recordSuccess()` closes the circuit.

---

## 7. Security, Authentication, Authorization & Moderation

- **Authentication**: `bcryptjs` password hashing (`users.password_hash`), signed JWTs (`jsonwebtoken`), and `requireAuth` / `requireAdmin` Fastify middleware enforcing server-side `fan` / `admin` RBAC.
- **CORS & WebSocket Origin Validation**: Production Fastify CORS and WebSocket `upgrade` handlers validate `Origin` against `FRONTEND_ORIGIN`.
- **Chat Moderation & Rate Limiting**: Sliding-window limit (5 messages / 10s per user) backed by Redis with in-memory fallback, plus two-stage deterministic + LLM moderation returning `HTTP 422` for abusive/prompt-injection content.

---

## 8. Engineering Trade-Offs, Limitations & Data Boundaries

- **`SIMULATOR` vs. `REAL_PROVIDER` Boundary**:
  - `demo` is permanently `SIMULATOR`, driven by `demoSimulator` with PostgreSQL session advisory lock `928374651`.
  - `commitDelivery` explicitly rejects any `REAL_PROVIDER` match ID.
  - Real-world cricket sync (`RealMatchSyncService`, `SportScoreProvider`) is **disabled by default** (`REAL_CRICKET_DATA_ENABLED=false`) in production; when enabled, snapshot-only matches emit `score_update` events rather than synthetic deliveries.
- **In-Memory Fallback**: When Redis is unavailable, Pub/Sub, rate limiting, and AI coordination degrade safely to single-process memory without cross-instance guarantees.

---

## 9. Production Deployment Topology

| Layer | Service | Details |
| --- | --- | --- |
| Frontend | **Vercel** | `https://krikbuzz-live-pb6v.vercel.app` (`apps/web`, Vite + Workbox PWA) |
| Backend API & WS | **Render** | `https://krikbuzz-live-api1.onrender.com` (`apps/api`, Fastify + `ws`, auto-migrates on boot) |
| Database | **Neon PostgreSQL** | Authoritative relational store (`DATABASE_URL`) |
| Cache / Pub/Sub | **Render Key Value** | Redis Pub/Sub, rate limits, distributed AI quotas (`REDIS_URL`) |
