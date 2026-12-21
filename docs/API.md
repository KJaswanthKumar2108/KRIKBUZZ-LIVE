# API Reference

## Health
- `GET /api/health` -> `200 OK` `{ "status": "ok" }`

## Authentication
- `POST /api/auth/signup` `{ email, password, name }` -> `201 Created` `{ token, user }` (always `role: "fan"`)
- `POST /api/auth/login` `{ email, password }` -> `200 OK` `{ token, user }`
- `GET /api/auth/me` (Bearer JWT) -> `200 OK` `{ user }`

## Matches & Balls
- `GET /api/matches` -> `200 OK` `{ matches: [...] }`
- `GET /api/matches/:id` -> `200 OK` `{ match, scoreboard, engineState, recentBalls, inningsSummaries, matchPulse }`
- `GET /api/matches/:id/balls?since=<seq>` -> `200 OK` `{ balls: [...] }` (ascending `seq`)
- `POST /api/matches/:id/simulate` (Admin Bearer JWT) -> `201 Created` `{ seq, event, committedAt }`

## Predictions & Leaderboard
- `POST /api/matches/:id/predictions` (Bearer JWT) `{ innings, over, bucket }` -> `201 Created` | `409 PredictionLocked / DuplicatePrediction`
- `GET /api/matches/:id/predictions/me` (Bearer JWT) -> `200 OK` `{ predictions: [...] }`
- `GET /api/matches/:id/leaderboard` -> `200 OK` `{ leaderboard: [...] }`

## Fan Chat & AI
- `GET /api/matches/:id/chat` -> `200 OK` `{ messages: [...] }`
- `POST /api/matches/:id/chat` (Bearer JWT) `{ text }` -> `201 Created` | `422 ModerationRejected` | `429 RateLimited`
- `POST /api/matches/:id/ask` `{ question }` -> `200 OK` `{ answer, provenance, facts? }`
- `GET /api/admin/diagnostics` (Admin Bearer JWT) -> `200 OK`
