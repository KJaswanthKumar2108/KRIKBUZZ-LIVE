# SportScore API Endpoint Correction & Validation Report

**Date:** 2026-12-27  
**Repository:** `C:\MY PROGRAMMING\krikbuzz-live` (`main`, `REAL_CRICKET_DATA_ENABLED=false`)

---

## 1. Verified Endpoints

| Endpoint | URL | HTTP Status | Content-Type | Latency |
| --- | --- | --- | --- | --- |
| Live cricket | `https://sportscore.com/api/v1/cricket/live/` | `200` | `application/json` | `872 ms` |
| Fixtures (daily) | `https://sportscore.com/api/v1/fixtures/?sport=cricket&date=2026-12-27` | `200` | `application/json` | `176 ms` |
| Search | `https://sportscore.com/api/v1/search/?sport=cricket&q=India` | `200` | `application/json` | `355 ms` |
| Match details | `https://sportscore.com/api/v1/match/?sport=cricket&slug=india-vs-sri-lanka` | `200` | `application/json` | `171 ms` |

---

## 2. Representative Response Schemas

- **Live / Fixtures List (`{ sport, date, count, matches }`)**:
  - `matches[]` items contain: `home`, `away`, `home_slug`, `away_slug`, `home_score`, `away_score`, `status` (`"live"`, `"finished"`, `"notstarted"`), `status_text` (`"1st innings (home)"`, `"End of day"`, `"Finished"`), `competition`, `competition_slug`, `url` (`"/cricket/match/<slug>/"`), `time` (ISO-8601), `home_innings[]` / `away_innings[]` (`{ runs, wickets, overs, super_over }`), `result_text`, `winner`.
- **Match Detail (`{ sport, match, updated }`)**:
  - `match` includes all list fields plus `id`, `cricket` (`{ home: { runs, wickets, overs }, away: { runs, wickets } }`), `scorecard: { innings }`, `incidents: []`, `stats`, `lineups`, `tracker`.
  - **Ball-by-ball availability**: `incidents` was empty (`0` items) and no delivery-level IDs are provided; `hasBallByBall` is accurately `false` (snapshot-only).

---

## 3. Adapter & Configuration Changes

- [env.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/config/env.ts) & [.env.example](file:///c:/MY%20PROGRAMMING/krikbuzz-live/.env.example): Updated default `SPORTSCORE_BASE_URL` to `https://sportscore.com/api/v1` (kept `REAL_CRICKET_DATA_ENABLED=false`).
- [sportscore.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/cricket-data/sportscore.ts):
  - Switched endpoints to `/cricket/live/`, `/fixtures/?sport=cricket&date=...`, and `/match/?sport=cricket&slug=...`.
  - Replaced raw schemas with `SportScoreListResponseSchema` and `SportScoreDetailResponseSchema` matching live v1 responses.
  - Extracts stable `providerMatchId` slugs from `url` (`/cricket/match/<slug>/`), infers `T20`/`ODI`/`TEST` format, selects active innings from `status_text` / innings arrays, keeps `hasBallByBall: false`, and retains `8000 ms` timeout, bounded retry, and 60s `429` cooldown.
- [cricketdata.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/cricket-data/cricketdata.ts):
  - Explicitly marked `CricketDataOrgProvider` unavailable (`isConfigured() => false`, `healthy: false`, methods throw explicit unavailable error) so it is never treated as an operational fallback.

---

## 4. Test Fixtures & Results

- **Recorded Fixtures & Unit Tests** ([real-cricket-data.test.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/tests/unit/real-cricket-data.test.ts)): Recorded sanitized SportScore v1 live, finished, and upcoming fixtures; tests normalization, empty `matches: []`, `429`/`5xx`, duplicate snapshot suppression, `score_update` schema, `SIMULATOR` isolation, and `CricketDataOrgProvider` unavailability.
- **Opt-In Live Smoke Test** ([sportscore-live-smoke.test.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/tests/integration/sportscore-live-smoke.test.ts)): Gated on `SPORTSCORE_LIVE_SMOKE=1` (skipped in normal CI).

### Regression Validation Results
- `npm run typecheck`: **PASSED** (all 4 workspaces).
- `npm run build`: **PASSED** (all 4 workspaces + PWA `dist/sw.js`).
- `npm run test:unit`: **15 files passed, 85 / 85 tests passed**.
- `npm run test:contract`: **1 file passed, 10 / 10 tests passed**.
- `npm run test:integration` (`REDIS_URL=redis://localhost:6379`, `SPORTSCORE_LIVE_SMOKE=1`): **6 files passed (12 tests)** including `sportscore-live-smoke.test.ts` (`1/1`, `1548 ms`) and `redis-multi-instance.test.ts` (`4/4`, `6657 ms`); `gemini-live-smoke.test.ts` (2 tests) skipped because `GEMINI_API_KEY` is not set in the agent shell.

---

## 5. Remaining Blockers & Updated Production-Readiness Verdict

### **Updated Verdict: READY WITH CONDITIONS** *(for controlled activation after committing/deploying these SportScore v1 endpoint fixes)*
- **Blockers Resolved**: SportScore v1 endpoints (`/cricket/live/`, `/fixtures/`, `/match/`) are live-verified (`200 OK`, JSON) and pass opt-in smoke + recorded fixture tests.
- **Remaining Conditions Before Setting `REAL_CRICKET_DATA_ENABLED=true` on Render**:
  1. Commit and push these changes to `main` and allow Render to deploy them (do not enable `REAL_CRICKET_DATA_ENABLED=true` before deploy, because the older build still points to `/api/widget/...`).
  2. Confirm `SPORTSCORE_BASE_URL` on Render is unset (so it uses the new default `https://sportscore.com/api/v1`) or explicitly set to `https://sportscore.com/api/v1`.
  3. Snapshot-only limitation remains by design: SportScore v1 does not provide delivery-level ball-by-ball IDs (`hasBallByBall: false`), so `REAL_PROVIDER` matches emit `score_update` snapshots rather than fabricated `ball` events.
