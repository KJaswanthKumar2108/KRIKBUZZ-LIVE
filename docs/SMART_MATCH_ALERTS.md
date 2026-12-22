# Smart Match Alerts

Smart Match Alerts delivers real-time Web Push notifications for genuine, persisted match events in **Krikbuzz Live** — even when the application is closed.

## Supported Event Categories
- **Wickets** (`wickets`) — batter dismissed, bowler, score, overs.
- **Sixes** (`sixes`) & **Fours** (`fours`) — detected strictly from actual bat runs (`runsBat`), never extras.
- **Player Milestones** (`milestones`) — 50 and 100 cumulative innings runs, triggered once per batter per innings.
- **End of Overs** (`overs`) — triggered only on the 6th legal ball.
- **Innings Breaks** (`inningsBreaks`) & **Match Results** (`matchResults`).

## VAPID Key Generation
Generate a VAPID key pair once using the `web-push` CLI:
```bash
npx web-push generate-vapid-keys
```
Add the generated keys to `.env` (never commit `.env` or private keys):
```env
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:alerts@krikbuzz.live
```
If VAPID keys are omitted, `/api/alerts/capability` returns `{ pushAvailable: false }` and the UI clearly informs the user without crashing.

## Idempotency & Reliability
- Every detected alert constructs a deterministic `eventKey` (e.g. `demo:inn1:seq142:wicket` or `demo:cycle0:inn1:milestone_Aarav Sharma_50`).
- `alert_deliveries` enforces `UNIQUE (event_key)` with `onConflictDoNothing()`, preventing duplicate alerts across reconnects, event replays, restarts, or multiple workers.
- Expired browser subscriptions returning HTTP `404` or `410` are automatically deleted from `push_subscriptions`.

## Service Worker Integration
- `apps/web/src/sw.ts` uses Workbox `injectManifest` to preserve precaching and `/api/matches` `NetworkFirst` caching while handling `push` and `notificationclick` events.
- Clicking a notification focuses an existing Krikbuzz Live window and navigates to `/match/<matchId>` (or opens a new window).
