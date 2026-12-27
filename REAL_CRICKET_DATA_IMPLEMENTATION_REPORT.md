# Krikbuzz Live — Real-World Cricket Data Implementation Report

**Status:** Implemented locally and verified; **feature-flagged OFF by default (`REAL_CRICKET_DATA_ENABLED=false`)**  
**Repository:** `C:\MY PROGRAMMING\krikbuzz-live`

---

## 1. Implementation Summary

### A. Provider-Independent Adapter (`apps/api/src/services/cricket-data/`)
- [types.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/cricket-data/types.ts): Defines `CricketDataProvider`, `NormalizedCricketMatch`, `NormalizedDelivery`, `ProviderHealthStatus`, `parseOversToLegalBalls`, and `buildRealMatchId`.
- [sportscore.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/cricket-data/sportscore.ts): Implements `SportScoreProvider` with Zod payload validation, bounded `8000ms` `AbortController` timeouts, 1 bounded retry on `5xx`/network errors, 60-second rate-limit cooldown on HTTP `429`, mandatory `"Powered by SportScore"` (`https://sportscore.com/`) attribution, and explicit `hasBallByBall: false` for snapshot-only lists.
- [cricketdata.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/cricket-data/cricketdata.ts): Optional secondary `CricketDataOrgProvider` scaffold (inactive unless `CRICKETDATA_API_KEY` is configured and selected).

### B. Redis-Coordinated Sync & Duplicate Suppression (`apps/api/src/services/cricket-data/sync-service.ts`)
- `RealMatchSyncService` coordinates polling across API instances with a Redis distributed lock (`real_cricket:sync:lock:<provider>`) and in-memory fallback when Redis is absent.
- Computes `computeSnapshotHash(match)` and skips DB writes and WebSocket broadcasts when unchanged.
- Never fabricates synthetic `balls` rows or `WsBallEvent`s for snapshot-only matches; instead upserts `matches`/`match_state` and publishes an additive `WsScoreUpdateEvent` (`type: 'score_update'`).

### C. Simulator & Data-Source Isolation
- `matches` schema ([schema.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/database/schema.ts)) and additive migration [0004_real_cricket_data.sql](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/drizzle/0004_real_cricket_data.sql) add `data_source` (`'SIMULATOR'` default | `'REAL_PROVIDER'`), `provider_name`, `provider_match_id`, `provider_attribution`, `provider_attribution_url`, `has_ball_by_ball`, `last_synced_at`, and `snapshot_hash`.
- `commitDelivery` in [demo-simulator.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/simulator/demo-simulator.ts) explicitly rejects any `REAL_PROVIDER` match.
- `RealMatchSyncService` never modifies `SIMULATOR` matches (`demo`).

### D. API & Frontend Integration
- `GET /api/matches` returns `dataSource`, `providerName`, `providerAttribution`, `providerAttributionUrl`, `hasBallByBall`, and `lastSyncedAt`, filtering out `REAL_PROVIDER` matches when `REAL_CRICKET_DATA_ENABLED=false`.
- `GET /api/matches/real/discover` returns real-match discovery data when enabled, or `{ enabled: false, matches: [], fixtures: [] }` when disabled.
- `GET /api/admin/diagnostics` exposes `realCricketData` sync status without secrets.
- Frontend ([LandingPage.tsx](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/web/src/pages/LandingPage.tsx), [LiveMatchPage.tsx](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/web/src/pages/LiveMatchPage.tsx), [wsManager.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/web/src/services/wsManager.ts), [matchStore.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/web/src/stores/matchStore.ts)) supports `/match/:id`, handles `score_update` WebSocket events, distinguishes `SIMULATOR DEMO` vs `REAL MATCH` (live/upcoming/completed), displays `Score snapshots` vs `Ball-by-ball`, and renders the mandatory `"Powered by SportScore"` link.

---

## 2. Configuration Documentation

| Variable | Default | Purpose |
| --- | --- | --- |
| `REAL_CRICKET_DATA_ENABLED` | `false` | Master feature flag; keeps real-match sync and discovery disabled by default |
| `REAL_CRICKET_PROVIDER` | `sportscore` | Active provider (`sportscore` or `cricketdata`) |
| `REAL_CRICKET_SYNC_INTERVAL_MS` | `30000` | Polling interval in milliseconds (`5000`–`3600000`) |
| `SPORTSCORE_BASE_URL` | `https://sportscore.com/api/widget` | SportScore API base URL (no API key required) |
| `CRICKETDATA_API_KEY` | `""` | Optional CricketData.org key (only if `cricketdata` is selected) |
| `CRICKETDATA_BASE_URL` | `https://api.cricapi.com/v1` | CricketData.org API base URL |

---

## 3. Known Limitations
1. SportScore free widget lists provide score snapshots (`hasBallByBall: false`), not guaranteed delivery-level IDs; ball-by-ball feeds, MatchPulse delivery swings, and over-by-over prediction scoring are therefore not fabricated for snapshot-only matches.
2. Live external SportScore HTTP responses were not called in automated tests (tests use deterministic fixture responses; production rollout requires explicit approval and setting `REAL_CRICKET_DATA_ENABLED=true`).

---

## 4. Deployment & Rollback Instructions
- **Pre-deploy**: Run `npm run db:migrate` (automatic on API startup via `runMigrations()`), which applies additive migration `0004_real_cricket_data.sql` safely with `IF NOT EXISTS`.
- **Enable**: Set `REAL_CRICKET_DATA_ENABLED=true` on Render only after approval.
- **Instant Rollback**: Set `REAL_CRICKET_DATA_ENABLED=false` on Render (zero DB rollback needed; `demo` and all `SIMULATOR` features continue unaffected).
