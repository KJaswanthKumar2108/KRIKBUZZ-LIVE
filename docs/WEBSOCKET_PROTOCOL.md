# WebSocket Protocol

Endpoint: `/ws?matchId=demo&since=0`

## Server Events
- `ball`: `{ type: "ball", seq, matchId, ball: { innings, over, ballInOver, batter, bowler, runsBat, extras, totalRuns, extraType, isLegal, wicket, ... } }`
- `commentary`: `{ type: "commentary", seq, matchId, text, source }`
- `chat`: `{ type: "chat", matchId, message: { id, userId, userName, text, createdAt } }`
- `leaderboard`: `{ type: "leaderboard", matchId, innings, overNumber }`

## Gap-Free Reconnection Protocol
1. Client connects with `?matchId=demo&since=<lastAppliedSeq>`.
2. Server subscribes to Redis/PubSub channel `match:demo:events` and buffers live events.
3. Server queries PostgreSQL `balls WHERE seq > since ORDER BY seq ASC` and sends replay.
4. Server flushes buffered live events, dropping any with `seq <= cursorSeq`.
5. Server transitions to live streaming; client deduplicates by `lastAppliedSeq` and fetches `/api/matches/:id/balls?since=` if a gap is detected.
