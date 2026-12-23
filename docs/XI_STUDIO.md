# Krikbuzz XI Studio — Intelligent Fantasy Cricket Team Builder

> **Informational Only:** Krikbuzz XI Studio is an informational fantasy team-building tool. It involves no real-money contests, betting, deposits, or gambling. All live player statistics in the `demo` fixture are **simulated demo data**.

## 1. Architecture
- **Shared Contracts** (`packages/shared/src/index.ts`): `FANTASY_RULES_DEFAULT`, `FantasyRoleSchema`, `CreateFantasyTeamRequestSchema`, `UpdateFantasyTeamRequestSchema`.
- **Rules, Stats & Recommendations** (`packages/cricket-engine/src/fantasy.ts` & `rosters.ts`):
  - `getDemoPlayerPool()` (22 players: 11 Mumbai Mavericks `MUM`, 11 Bengaluru Blasters `BLR`; 2 WK, 4 BAT, 2 AR, 3 BOWL per team).
  - `validateFantasyTeam(input, pool, rules)`
  - `computeFantasyPlayerIntelligence(engine, cycleBalls, pool)`
  - `generateFantasyRecommendations(players, totalRecordedBalls, rules)`
- **Database** (`apps/api/src/database/schema.ts`, migration `0002_flaky_vargas.sql`): `fantasy_teams` table (`id`, `user_id`, `match_id`, `name`, `player_ids`, `captain_id`, `vice_captain_id`, `rule_version`, `created_at`, `updated_at`).
- **API** (`apps/api/src/modules/fantasy/routes.ts`):
  - `GET /api/fantasy/matches`
  - `GET /api/fantasy/matches/:matchId/players`
  - `GET /api/fantasy/matches/:matchId/recommendations`
  - `GET /api/fantasy/teams`, `POST /api/fantasy/teams`, `GET /api/fantasy/teams/:teamId`, `PUT /api/fantasy/teams/:teamId`, `DELETE /api/fantasy/teams/:teamId`
- **Frontend** (`apps/web/src/pages/FantasyPage.tsx` at `/fantasy`).

## 2. Team Validation Rules (`FANTASY_RULES_DEFAULT`)
- Exactly **11** unique valid players from the match pool.
- Both teams represented; maximum **7** players from one team.
- Minimums: **1+ WK**, **3+ BAT**, **1+ AR**, **3+ BOWL**.
- Exactly **1 Captain** and **1 Vice-Captain** from the selected XI, and `captainId !== viceCaptainId`.
- Enforced both live in the UI and authoritatively on the backend inside transactions.

## 3. Player Statistics & Data Provenance
- Computed solely from committed `balls` (`seq > cycleStartSeq`) and `match_state.engine_state`.
- Zero-ball / zero-over players return `strikeRate: null` and `economy: null`, rendered as `"Data unavailable"` rather than fabricated numbers.
- All `demo` stats are explicitly labeled `Simulated Data`.

## 4. Recommendation Algorithm
- Deterministic scoring index combining recorded runs, boundaries, recent 18-ball involvement, wickets, and economy (when `totalRecordedBalls >= 6`).
- When `< 6` deliveries exist, sets `dataSufficiency: "insufficient"` and uses deterministic role-balanced selection.
- Generates **Recommended Balanced XI**, **Alternative Balanced XI**, **Captain**, and **Vice-Captain** with per-player explanations and an explicit heuristic disclaimer.

## 5. Known Limitations
- Player pool is currently scoped to the 22 players in the `demo` T20 fixture.
- Recommendations are heuristic and do not model pitch/weather conditions or external career records.
