# Krikbuzz Fan Arena — Real-Time Cricket Community

## 1. Architecture
Krikbuzz Fan Arena integrates directly with the existing Fastify API, PostgreSQL + Drizzle ORM, Redis Pub/Sub (with in-memory fallback), `MatchWebSocketServer`, `MatchPulse`, `moderateChatMessage`, and unified Match Leaderboard.

## 2. Database Schema (`drizzle/0003_mighty_jackpot.sql`)
- `match_reactions`: `UNIQUE (user_id, match_id, target_type, target_id)` — 1 reaction per user per target.
- `match_polls`, `match_poll_options`, `match_poll_votes` (`UNIQUE (poll_id, user_id)` — 1 vote per user per poll).
- `fan_activity`: chronological match-room events.
- `fan_engagement_ledger`: `UNIQUE (idempotency_key)` — prevents duplicate/farmed points.
- `fan_badges`: `UNIQUE (user_id, match_id, badge_key)`.
- `fan_reports`: moderation queue (`pending`, `reviewed_dismissed`, `reviewed_actioned`).

## 3. API Endpoints (`apps/api/src/modules/arena/routes.ts`)
- `GET /api/arena/matches/:matchId` — Room overview, online fan count, reactions, polls, trending MatchPulse moments, activity feed, engagement profile.
- `POST /api/arena/matches/:matchId/reactions` (auth, 10/10s rate limit)
- `POST /api/arena/matches/:matchId/polls` (auth, 3/60s rate limit, AI moderated -> HTTP 422 on abuse)
- `POST /api/arena/polls/:pollId/vote` (auth, 10/10s rate limit, transactional `FOR UPDATE`)
- `POST /api/arena/polls/:pollId/close` (auth: creator or admin)
- `GET /api/arena/matches/:matchId/me` (auth)
- `POST /api/arena/matches/:matchId/reports` (auth, 5/60s)
- `GET /api/arena/reports` & `PATCH /api/arena/reports/:reportId` (admin RBAC)

## 4. WebSocket Events (`matchId`-isolated)
- `fan_joined`, `fan_left`, `reaction_updated`, `poll_created`, `poll_vote_updated`, `poll_closed`, `fan_activity`, `fan_badge_awarded`.

## 5. Engagement & Badges (`FAN_ENGAGEMENT_CONFIG`)
- Points: Poll Vote (+5), Create Poll (+5), Chat (+2 with 15s cooldown bucket), Reaction (+1).
- Badges: `Matchday Regular`, `Prediction Pro`, `Boundary Believer`, `Wicket Watcher`, `Community Champion`.
- Combined with prediction points in `GET /api/matches/:id/leaderboard`.

## 6. Known Limitations
- Online fan count reflects active WebSocket connections on the current API node unless backed by a shared Redis presence set.
