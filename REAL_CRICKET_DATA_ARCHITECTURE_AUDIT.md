# Krikbuzz Live — Real-World Cricket Data Architecture Audit & Provider Evaluation

**Status:** Phase 1 & Phase 2 Read-Only Audit Complete (Zero production code modified)  
**Repository:** `C:\MY PROGRAMMING\krikbuzz-live`  
**Date:** 2026-12-27

---

## 1. Existing Architecture

Krikbuzz Live is an npm workspaces monorepo (`@krikbuzz/shared`, `@krikbuzz/cricket-engine`, `@krikbuzz/api`, `@krikbuzz/web`):

- **Database (`apps/api/src/database/schema.ts`, Drizzle ORM + PostgreSQL):**
  - `matches` (`id`, `name`, `format`, `status`, `currentInnings`, `currentOver`, `currentLegalBall`, `createdAt`, `updatedAt`).
  - `match_state` (`matchId` PK/FK, `innings`, `totalRuns`, `wickets`, `legalBalls`, `currentRunRate`, `target`, `striker`, `nonStriker`, `currentBowler`, `partnership` jsonb, `engineState` jsonb).
  - `balls` (`matchId`, `seq` unique per match, `innings`, `overNumber`, `ballInOver`, `batter`, `bowler`, `runsBat`, `extras`, `totalRuns`, `extraType`, `isLegal`, `isWicket`, `wicketType`, `dismissedPlayer`, `commentaryStatus`).
  - `commentary`, `event_outbox`, `predictions`, `prediction_results`, `chat_messages`, `innings_summaries`, `xi_teams`, `arena_*`, `push_*`.
- **Cricket Engine (`packages/cricket-engine`):**
  - Deterministic state machine (`applyDelivery`, `generateWeightedDelivery`, `getActiveInnings`, `computeMatchPulseSnapshot`, `formatOvers`).
- **Simulator (`apps/api/src/simulator/demo-simulator.ts`):**
  - Single-instance PostgreSQL session advisory lock (`DEMO_LOCK_KEY = 928374651`) running `commitDelivery('demo')` every `SIMULATOR_INTERVAL_MS` (default `2500ms`).
  - Persists into `balls`, `match_state`, `matches`, `prediction_results`, and `event_outbox` atomically, then triggers commentary, innings summary, alerts, and MatchPulse.
- **Realtime & Pub/Sub (`apps/api/src/websocket/server.ts`, `apps/api/src/services/pubsub.ts`):**
  - Native `ws` server at `/ws?matchId=...&since=...&token=...`.
  - Subscribes to Redis Pub/Sub (with in-memory fallback), buffers live events during `balls` DB replay (`seq > since`), deduplicates `ball` events by `seq`, and delivers `WsServerEvent` JSON frames.
- **Frontend (`apps/web`):**
  - React + Vite + Workbox PWA (`dist/sw.js`), TanStack Query, `LiveMatchPage` (`/match/:id`), `LandingPage` (`/`), `PredictionsPage`, `LeaderboardPage`, `FanChatPage`, `AskMatchPage`, `CompanionPage`, `AnalyticsPage`, `FantasyPage`, `ArenaPage`, `AlertsPage`, `DiagnosticsPage`.

---

## 2. Existing Contracts That Must Remain Compatible

- **REST Routes:**
  - `GET /api/matches` — returns `{ matches: [...] }` with `id`, `name`, `format`, `status`, `currentInnings`, `currentOver`, `currentLegalBall`, `updatedAt`, `totalRuns`, `wickets`, `legalBalls`, `currentRunRate`, `target`, `overs`, `isDemo`.
  - `GET /api/matches/:id` — returns `{ match, scoreboard, engineState, recentBalls, inningsSummaries, matchPulse }`.
  - `GET /api/matches/:id/pulse`, `GET /api/matches/:id/balls?since=...`, `POST /api/matches/:id/companion/ask`, `POST /api/matches/:id/companion/summary`, predictions, chat, fantasy, arena, alerts, admin diagnostics.
- **WebSocket Contract (`packages/shared/src/index.ts`):**
  - `WsBallEvent` (`type: 'ball'`, `seq`, `matchId`, `ball`), `WsCommentaryEvent`, `WsChatEvent`, `WsLeaderboardEvent`, `WsMatchPulseEvent`, `WsArenaEvent`, etc.
  - Sequence-ordered replay (`since` query parameter) for simulator matches.
- **Auth & RBAC:**
  - JWT authentication and `fan` / `admin` roles unchanged.

---

## 3. Phase 2 — Provider Evaluation

| Criterion | Primary: **SportScore Cricket API** (`sportscore.com/developers/cricket-api/`) | Secondary: **CricketData.org** (`cricketdata.org`) |
| --- | --- | --- |
| **Auth / Free Cost** | Free forever; **no API key or sign-up required** | Free tier with API key sign-up (no credit card) |
| **Free Rate Limit** | ~10,000 requests / 24 hours per IP (burst-friendly); list endpoints return up to 50 matches/call | **100 hits / day** (shared across all endpoints; tracked in `info.hitsToday` / `info.hitsLimit`) |
| **Competitions** | International, IPL, BBL, PSL, major franchise leagues | International, IPL, domestic, franchise, women's cricket |
| **Fixtures & Live Scores** | Live/recent matches, team fixtures & schedules, standings, brackets | Current matches, series, fixtures |
| **Scorecards & Players** | Match details, innings breakdowns, player stats, top scorers | Full scorecards, player stats, team details (same schema as paid tiers) |
| **Ball-by-Ball** | Play-by-play / ball-by-ball on supported matches (availability varies by competition/match) | Ball-by-ball endpoint exists, but free tier lags a few minutes behind real time |
| **Data Freshness** | Near real-time REST snapshots | Free tier typically lags a few minutes behind real time |
| **Attribution** | **Mandatory visible "Powered by SportScore" link** to `https://sportscore.com/` on every screen/page displaying its data (`rel="nofollow"` permitted) | Fair-use illustration norms for flags/logos; source attribution recommended |
| **Commercial Terms** | Free with visible attribution; white-label / badge-free requires direct commercial agreement | Free tier intended for testing/personal/light use; multi-account key farming prohibited; commercial scale requires paid tier |
| **API Stability** | OpenAPI 3.0 widget/REST endpoints; CORS-open; no betting odds | Stable JSON REST API with explicit quota telemetry; no betting odds |

**Recommendation:** Use **SportScore** as the default primary free provider (no API key required, 10,000 req/day/IP, IPL/international/franchise coverage) with **CricketData.org** as an optional secondary adapter behind a common `CricketDataProvider` interface when `CRICKETDATA_API_KEY` is configured. Always enforce visible **"Powered by SportScore"** attribution in the UI whenever `REAL_PROVIDER` data is displayed, and never assume ball-by-ball data is present unless the match payload explicitly includes verified deliveries.

---

## 4. Provider Integration Design

- **Modular Adapter (`apps/api/src/services/cricket-data/`):**
  - `CricketDataProvider` interface:
    - `getLiveMatches()`
    - `getFixtures(date?)`
    - `getMatchDetails(providerMatchId)`
    - `getScorecard(providerMatchId)`
    - `getBallByBall(providerMatchId)` (returns `null` / `{ supported: false }` unless the provider genuinely supplies delivery-level data with stable delivery IDs)
    - `getProviderHealth()`
  - `SportScoreProvider` + optional `CricketDataOrgProvider` behind the abstraction.
  - Strict Zod normalization into internal Krikbuzz DTOs, keeping `providerId` (`sportscore` | `cricketdata`) and `providerMatchId` separate from internal `matches.id` (e.g. `real:sportscore:<providerMatchId>`).
  - Backend-only provider calls; frontend never calls external providers directly and never sees provider credentials.

---

## 5. Database Impact

- **Zero breaking changes to existing tables or `demo` match:**
  - Existing `matches`, `match_state`, `balls`, `predictions`, `commentary`, etc. remain intact.
  - Minimal additive columns or a companion metadata table (`match_sources` or nullable additive columns on `matches`: `data_source` `'SIMULATOR' | 'REAL_PROVIDER'` defaulting to `'SIMULATOR'`, `provider_name`, `provider_match_id`, `provider_attribution`, `has_ball_by_ball`, `last_synced_at`, `snapshot_hash`) so `demo` and all existing queries continue working with zero schema breakage.
  - Existing `matches` rows automatically default to `data_source = 'SIMULATOR'`.

---

## 6. WebSocket Impact

- **No fabricated `ball` events for snapshot-only matches:**
  - Introduce a distinct additive `WsScoreUpdateEvent` (`type: 'score_update'`, `matchId`, `dataSource: 'REAL_PROVIDER'`, `snapshot`, `updatedAt`, `hasBallByBall`) in `@krikbuzz/shared`.
  - Keep `WsBallEvent` (`seq`-ordered) strictly for simulator deliveries or genuinely verified provider deliveries with stable delivery IDs.
  - Existing `/ws?matchId=...&since=...` replay and `deliverEvent` deduplication remain unchanged for `demo` and `SIMULATOR` matches.

---

## 7. Simulator Isolation Strategy

- Explicit `dataSource: 'SIMULATOR' | 'REAL_PROVIDER'` identity on every match.
- `demo` is permanently `SIMULATOR` (`isDemo: true`).
- `demoSimulator` keeps its PostgreSQL advisory lock (`DEMO_LOCK_KEY = 928374651`) and only processes `DEMO_MATCH_ID` (`'demo'`).
- `commitDelivery` rejects or guards against any `REAL_PROVIDER` matchId.
- Real-match sync service (`RealMatchSyncService`) only updates `REAL_PROVIDER` matches and never invokes `generateWeightedDelivery` or writes synthetic `balls`.

---

## 8. Rate-Limit & Sync Coordination Strategy

- **Redis-coordinated polling** (with single-instance in-memory fallback when Redis is unavailable):
  - Distributed lock/lease in Redis (`real_sync:lock:<provider>`) so multiple API instances do not poll the external provider concurrently.
  - Respect provider refresh intervals (e.g. `REAL_CRICKET_SYNC_INTERVAL_MS >= 30000` for SportScore, `>= 900000` if CricketData free tier 100 hits/day is active) and cache responses in Redis/memory.
  - Bounded HTTP timeouts (e.g. `8000ms`), exponential backoff on `429`/`5xx`, and `snapshot_hash` comparison so unchanged snapshots do not publish duplicate WebSocket events or DB writes.

---

## 9. Feature Compatibility & Graceful Degradation

- **MatchPulse:** Computes only from verified available state; marks historical/player-level insights unavailable when ball-by-ball history is absent.
- **AI Companion:** Grounded solely on verified provider snapshot/scorecard fields; explicitly states when ball-by-ball or player history is unavailable.
- **Commentary:** Never fabricates official ball-by-ball commentary for snapshot-only matches.
- **XI Studio:** Uses real squads only when supplied by the provider; clearly labels incomplete player metadata.
- **Predictions:** Locks against real-match `innings`/`over` state; disabled cleanly if over-level progression is unavailable.
- **Smart Alerts:** Fires only on verified state transitions (e.g. wicket count increase, innings break, match completion) deduplicated by match + state key.
- **Fan Arena:** Operates independently on `matchId`.

---

## 10. Risks, Mitigations & Feature-Flagged Rollout

| Risk | Mitigation |
| --- | --- |
| Upstream provider outage / schema drift | Strict Zod validation, bounded timeouts, exponential backoff, cached last-known-good state, graceful fallback to `demo` |
| Unintended quota exhaustion | Feature-flagged off by default (`REAL_CRICKET_DATA_ENABLED=false`), Redis sync lock + response caching, configurable poll interval |
| Fake deliveries polluting `balls` / replay | Strict `SIMULATOR` vs `REAL_PROVIDER` isolation; distinct `score_update` WS event for snapshots |
| Missing attribution | Mandatory `providerAttribution` field rendered on real-match cards & scorecards |

**Feature Flags (all disabled by default):**
- `REAL_CRICKET_DATA_ENABLED=false`
- `REAL_CRICKET_PROVIDER=sportscore` (`sportscore` | `cricketdata`)
- `REAL_CRICKET_SYNC_INTERVAL_MS=30000`
- `CRICKETDATA_API_KEY=` (optional; only needed if `REAL_CRICKET_PROVIDER=cricketdata`)

---

## 11. Tests Required (Phase 8)

1. `npm run typecheck`, `npm run build`, `npm run test:unit`, `npm run test:contract`, `npm run test:integration` (including Redis multi-instance tests).
2. Fixture-based provider normalization tests (live, upcoming, completed, missing/stale fields, malformed payloads).
3. Duplicate snapshot suppression (`snapshot_hash` unchanged -> no duplicate WS publish).
4. Provider rate-limit (`429`) and outage (`5xx`/timeout) backoff & graceful degradation tests.
5. `SIMULATOR` vs `REAL_PROVIDER` isolation tests (`demo` untouched; real matches reject synthetic deliveries).
6. WebSocket ordering/reconnect replay + 50 concurrent WebSocket clients load test.
7. Feature-flag disabled-by-default verification (`REAL_CRICKET_DATA_ENABLED=false` leaves `demo` and existing APIs identical).
