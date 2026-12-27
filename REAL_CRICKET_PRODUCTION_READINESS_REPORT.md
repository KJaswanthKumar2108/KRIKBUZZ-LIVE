# Krikbuzz Live — Production Readiness Audit for Real Cricket Data

**Audit Mode:** Read-Only (zero source files modified, zero commits/pushes, `REAL_CRICKET_DATA_ENABLED=false`)  
**Repository:** `C:\MY PROGRAMMING\krikbuzz-live` (`main` @ `72f0afc20ab1837b92011a9c56477966a4c7451a`)  
**Production Frontend:** `https://krikbuzz-live-pb6v.vercel.app`  
**Production Backend:** `https://krikbuzz-live-api1.onrender.com`  
**Date:** 2026-12-27

---

## 1. Executive Readiness Verdict

### **Verdict: NOT READY** *(for enabling `REAL_CRICKET_DATA_ENABLED=true`)*  
*(Existing production Krikbuzz Live `SIMULATOR` / `demo` platform is **OPERATIONAL & HEALTHY** with the feature flag disabled.)*

The internal architecture, additive database migration (`0004_real_cricket_data.sql`), simulator isolation, Redis locking, duplicate suppression, WebSocket `score_update` handling, and frontend attribution are verified and already safely deployed with `REAL_CRICKET_DATA_ENABLED=false`. However, **enabling `REAL_CRICKET_DATA_ENABLED=true` is blocked** because the configured SportScore endpoints (`https://sportscore.com/api/widget/cricket/matches/live` and `/fixtures`) currently return **HTTP 404 (HTML)** in live reachability checks, and `CricketDataOrgProvider` is an unimplemented stub.

---

## 2. Production Health Findings

- **Render API Health (`GET /api/health`)**: HTTP `200` (`{"status":"ok"}`, `1809 ms`).
- **Vercel Frontend (`https://krikbuzz-live-pb6v.vercel.app`)**: HTTP `200` (`623 ms`).
- **Live Demo Match Progression (`GET /api/matches`)**:
  - Poll 1: `demo` at `85/5` (`13.2 ov`, `dataSource: "SIMULATOR"`, `updatedAt: 2026-12-27T14:54:51.750Z`).
  - Poll 2 (~8s later): `demo` at `87/6` (`14.0 ov`, `dataSource: "SIMULATOR"`, `updatedAt: 2026-12-27T14:55:01.753Z`).
  - Confirmed: Latest commit (`72f0afc`) is live on Render, migration `0004` has already applied cleanly, and `demo` is actively progressing.
- **Admin Diagnostics (`GET /api/admin/diagnostics`)**: Not queried directly in this read-only run because admin credentials were not supplied in the agent environment.

---

## 3. Migration Readiness & Execution Implications

- **Severity: LOW (Verified Safe)**
- `apps/api/drizzle/0004_real_cricket_data.sql` uses `ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS` and `CREATE UNIQUE INDEX IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`.
- `data_source` defaults to `'SIMULATOR'`, `has_ball_by_ball` defaults to `false`, and all provider columns are nullable.
- Production `/api/matches` already returns `"dataSource": "SIMULATOR"` on `demo`, confirming `0004` executed without disrupting existing data or queries.

---

## 4. Redis Coordination Findings

- **Severity: LOW (Verified Locally; Production Single/Multi-Instance Behavior Documented)**
- Local Redis multi-instance integration tests (`tests/integration/redis-multi-instance.test.ts`, 4/4) passed against `redis://localhost:6379`.
- `RealMatchSyncService` uses `SET real_cricket:sync:lock:<provider> <token> PX <ttlMs> NX` with ownership-checked `DEL` release and a local `this.syncing` guard.
- When Redis is unavailable (`pubsub.getCommandClient() === null`), it falls back to single-instance execution only (does not claim multi-instance locking).

---

## 5. SportScore Reachability & Data-Quality Findings

- **Severity: BLOCKER (SportScore Endpoint Path Mismatch / Unverified Live Payload)**
  - `GET https://sportscore.com/api/widget/cricket/matches/live` returned **HTTP `404` (`text/html`)** in `937 ms`.
  - `GET https://sportscore.com/api/widget/cricket/matches/fixtures` returned **HTTP `404` (`text/html`)** in `324 ms`.
  - `GET https://sportscore.com/developers/cricket-api/` returned **HTTP `403` Forbidden** to `Invoke-WebRequest`.
  - **Impact:** Enabling `REAL_CRICKET_DATA_ENABLED=true` with the current `SPORTSCORE_BASE_URL` and path suffixes (`/cricket/matches/live`, `/cricket/matches/fixtures`) will fail on every poll (`consecutiveFailures` increments, 0 matches synced).
- **Severity: HIGH (Secondary Provider Stub)**
  - `CricketDataOrgProvider` (`apps/api/src/services/cricket-data/cricketdata.ts`) currently returns empty arrays / `null` and is a placeholder scaffold rather than a live HTTP adapter.

---

## 6. Simulator Isolation Findings

- **Severity: LOW (Verified Safe)**
- `demoSimulator` continues using PostgreSQL session advisory lock `928374651` for `DEMO_MATCH_ID = 'demo'`.
- `commitDelivery` checks `matches.dataSource` inside its DB transaction and throws `Simulator isolation violation` if `dataSource === 'REAL_PROVIDER'`.
- `RealMatchSyncService.syncOnce()` skips any row where `existing.dataSource === 'SIMULATOR'`.

---

## 7. WebSocket & Frontend Compatibility

- **Severity: LOW (Verified Safe)**
- **Production WebSocket Smoke Test (`wss://krikbuzz-live-api1.onrender.com/ws?matchId=demo&since=0`)**: Connected cleanly (`connected: true`) and replayed **458** `ball` events.
- `score_update` (`WsScoreUpdateEvent`) is handled separately from `ball` events in `wsManager.ts` and `matchStore.ts`, preserving `lastAppliedSeq` and `/balls?since=...` replay.
- `LandingPage.tsx` and `LiveMatchPage.tsx` distinguish `SIMULATOR DEMO` vs `REAL MATCH`, display `Score snapshots` vs `Ball-by-ball`, and render `"Powered by SportScore"` (`https://sportscore.com/`, `rel="nofollow noreferrer"`).
- **Severity: MEDIUM (UX / Feature Guarding for Snapshot-Only Matches)**
  - Secondary pages (Predictions, Ask the Match, Companion, XI Studio) still default to `'demo'` unless passed a match ID; if navigated to a snapshot-only `REAL_PROVIDER` match, `balls` is empty so Companion/MatchPulse do not fabricate deliveries, though explicit UI banners on those subpages are minimal.

---

## 8. Security & Attribution Findings

- **Severity: LOW (Verified Safe)**
- No API keys, tokens, DB URLs, or Redis URLs exist in source control or frontend bundles.
- Frontend never calls SportScore or CricketData directly; all external HTTP calls stay in `apps/api`.
- SportScore attribution link (`https://sportscore.com/`, `rel="nofollow noreferrer"`) is rendered whenever `REAL_PROVIDER` data is displayed.

---

## 9. Test Results (Executed Against Commit `72f0afc`)

| Suite | Result | Details |
| --- | --- | --- |
| `npm run typecheck` | **PASSED** | All 4 workspaces (`shared`, `cricket-engine`, `api`, `web`) |
| `npm run build` | **PASSED** | All 4 workspaces + PWA `dist/sw.js` |
| `npm run test:unit` | **PASSED** | **15 files, 84 / 84 tests** (includes 5 real-cricket-data unit tests) |
| `npm run test:contract` | **PASSED** | **1 file, 10 / 10 tests** |
| `npm run test:integration` | **PASSED (with 2 opt-in skipped)** | **5 files, 11 / 11 non-Gemini tests passed** (includes `redis-multi-instance.test.ts` 4/4 against `redis://localhost:6379`); `gemini-live-smoke.test.ts` (2 tests) skipped because `GEMINI_API_KEY` is not set in the agent shell |
| Production Read-Only Smoke | **PASSED** | Render `/api/health` (`200`), `/api/matches` (`200`, live `demo` advancing), Vercel `/` (`200`), WebSocket `/ws?matchId=demo&since=0` (`458` replayed balls) |

---

## 10. Blockers & Remediation Steps

1. **[BLOCKER] Verify Exact SportScore API Endpoints & Response Schema**:
   - Inspect SportScore's OpenAPI 3.0 spec / MCP docs from a browser session (since automated CLI requests received `403`/`404`) to obtain the exact working REST base URL, endpoint paths, query parameters, and JSON field names.
   - Update `SPORTSCORE_BASE_URL`, `SportScoreProvider` paths, and `SportScoreMatchRawSchema` to match a recorded real SportScore JSON payload, and add an opt-in live SportScore smoke test.
2. **[HIGH] Implement `CricketDataOrgProvider` (if needed as fallback)**:
   - Implement actual `fetch` + normalization in `cricketdata.ts` with `info.hitsToday` / `info.hitsLimit` tracking if CricketData.org fallback is desired.
3. **[MEDIUM] Verify Admin Diagnostics on Render**:
   - After any endpoint fix, query `GET /api/admin/diagnostics` with an admin JWT to confirm `redis.connected === true` and `realCricketData.health.healthy === true` before enabling `REAL_CRICKET_DATA_ENABLED=true`.

---

## 11. Safe, Ordered Deployment & Activation Plan

1. **Keep `REAL_CRICKET_DATA_ENABLED=false` in production** while resolving the SportScore endpoint blocker.
2. Obtain SportScore's exact working endpoint URL and sample JSON payload; update `SportScoreProvider` + recorded fixture unit tests + opt-in live smoke test.
3. Run `typecheck`, `build`, `test:unit`, `test:contract`, `test:integration`, and the opt-in SportScore smoke test locally.
4. Commit and push to `main`; wait for Render + Vercel auto-deploy.
5. Verify `/api/health`, `/api/matches`, and `/api/admin/diagnostics` (`realCricketData.enabled === false`).
6. Set `REAL_CRICKET_DATA_ENABLED=true` on Render (only after explicit approval) and monitor Render logs + `/api/admin/diagnostics` + `/api/matches/real/discover` + frontend attribution.

---

## 12. Rollback Plan

- **Instant Feature-Flag Rollback (Zero Code / Zero DB Changes):**
  1. Set `REAL_CRICKET_DATA_ENABLED=false` in Render environment variables.
  2. Render restarts cleanly; `RealMatchSyncService` stops polling, `/api/matches` filters out `REAL_PROVIDER` rows, and `demo` (`SIMULATOR`) continues uninterrupted.
