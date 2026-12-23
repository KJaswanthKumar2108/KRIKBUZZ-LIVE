# MatchPulse AI — Live Win Probability & Match Momentum

> **Important Disclosure:** MatchPulse AI uses an **experimental, deterministic heuristic model** grounded in live match state. It is **not** a trained machine-learning model or an official bookmaker probability feed.

## 1. Architecture
- **Shared Contracts** (`packages/shared/src/index.ts`): `MatchPulseSnapshotSchema`, `MatchPulseTimelinePointSchema`, `MatchPulseMomentSchema`, and `WsMatchPulseEventSchema`.
- **Pure Engine** (`packages/cricket-engine/src/matchpulse.ts`):
  - `computeWinProbability(...)`
  - `computeMomentumFromWindow(...)`
  - `computeMatchPulseSnapshot(engine, cycleBalls)`
- **Backend Integration** (`apps/api/src/modules/matches/pulse-service.ts`, `routes.ts`, `demo-simulator.ts`, `websocket/server.ts`):
  - Recomputes only from **committed** PostgreSQL deliveries (`seq > cycleStartSeq`).
  - Publishes `{ type: "matchpulse", matchId, seq, pulse }` post-commit without blocking scoring or ball fan-out.
  - Exposes `GET /api/matches/:id/pulse` and embeds `matchPulse` in `GET /api/matches/:id` and on WebSocket reconnect.
- **Frontend UI** (`apps/web/src/components/MatchPulsePanel.tsx`, `LiveMatchPage.tsx`, `AnalyticsPage.tsx`):
  - Live two-team Win Probability bar, Match Pressure metrics, Rolling Momentum chart, Key Moments, grounded explanation, and Analytics Win Probability History & Highest Swing.

## 2. Win Probability Formula & Assumptions
- **Always sums to 100%**: `bowlingTeamPct = 100 - battingTeamPct` (integer percentages, guarded against `NaN`/`Infinity`).
- **First Innings**: Compares resource-adjusted projected total (`totalRuns + max(CRR, 6.5) * oversRemaining * wicketFactor`) against a T20 baseline par (`165` scaled by `maxOvers / 20`), mapped through a bounded logistic curve (`[10%, 90%]`), starting at `50% / 50%`.
- **Second Innings Chase**: Evaluates `CRR - RRR`, wickets remaining (`10 - wickets`), balls remaining, and recent momentum via a bounded logistic curve (`[2%, 98%]`). Handles completed states: target chased (`100% / 0%`), all-out/overs exhausted short (`0% / 100%`), and tied (`50% / 50%`, `isTied: true`).

## 3. Momentum Calculation
- Rolling window of up to the last **12 committed deliveries** in the active innings:
  - `(recentRunRate - 8.0) * 5.5 + recentBoundaries * 7.5 - recentWickets * 26 - dotBalls * 2`, clamped to `[-100, +100]`.
- Generates grounded explanations strictly from recorded events (latest wicket, two consecutive boundaries, multiple recent wickets, boundary surge, or tight spell).

## 4. Known Limitations
- Assumes a fixed T20 par score of 165 regardless of pitch/venue conditions or player matchups.
- Does not incorporate external weather, toss bias, or historical player averages.
