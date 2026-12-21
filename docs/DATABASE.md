# Database Schema

Managed with Drizzle ORM (`apps/api/src/database/schema.ts`) and SQL migrations (`apps/api/drizzle/`).

## Core Tables & Constraints
- `users`: `email` unique index, `role IN ('fan', 'admin')`.
- `matches`: permanent `demo` match seeded at startup.
- `match_state`: authoritative scoreboard + full `engine_state` JSONB locked with `SELECT ... FOR UPDATE` on every delivery and prediction submission.
- `balls`: `UNIQUE (match_id, seq)` and `INDEX (match_id, seq)`. Illegal deliveries (`wide`, `no_ball`) have `is_legal = false`.
- `predictions`: `UNIQUE (user_id, match_id, innings, over_number)`, `CHECK (bucket IN ('0-5', '6-10', '11+'))`.
- `prediction_results`: `UNIQUE (match_id, innings, over_number)` for idempotent over scoring.
- `commentary`: `UNIQUE (match_id, ball_seq)`.
- `event_outbox`: indexed on `(published_at, created_at)` for fast unprocessed event sweeping.
- `chat_messages`, `ai_audit_logs`, `innings_summaries`.
