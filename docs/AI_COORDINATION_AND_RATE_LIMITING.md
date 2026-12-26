# Krikbuzz Live — Production Groq Rate-Limiting & AI Priority Architecture

## 1. Root Cause
In production, the background `CommentaryWorker` (`apps/api/src/workers/commentary.ts`) called `callGroq()` unconditionally for every committed delivery (~every 2.5 seconds = 24 RPM). Sharing a single Groq API key/model (`qwen/qwen3.8-27b`) with user-facing `Companion Ask` and `Companion Summary` exhausted Groq's per-minute rate limits (`HTTP 429`), causing user-facing Companion Summary requests to return `503 ProviderUnavailable`.

## 2. Architecture Changes

### A. Shared Redis-Backed AI Coordinator (`apps/api/src/services/ai-coordinator.ts`)
- **Priority Queue**:
  - Priority `1`: User-triggered Companion Ask & Companion Summary (evicts lower-priority pending tasks when full).
  - Priority `2`: Important event commentary (wickets, boundaries, milestones, over completions) & innings summaries.
  - Priority `3`: Routine background commentary.
- **Atomic Redis Coordination**:
  - Uses `pubsub.getCommandClient()` with atomic `SET ... NX PX` and a Lua script (`OPEN_CIRCUIT_LUA`) to share circuit-breaker state (`ai:cb:open_until`, `ai:cb:failures`), recovery probes (`ai:cb:probe`), commentary deduplication (`ai:dedupe:<key>`), and minimum background commentary interval (`ai:commentary:slot`) across API instances.
  - Automatically falls back to local in-memory coordination if Redis is unavailable, without blocking scoring or WebSockets.
- **Rate-Limit Circuit Breaker**:
  - Opens on `HTTP 429` (or `AI_CIRCUIT_BREAKER_THRESHOLD` consecutive failures), respecting `Retry-After` or exponential backoff with jitter (`AI_CIRCUIT_BREAKER_COOLDOWN_MS` up to 300s).
  - Immediately skips Priority `2`/`3` background calls while open, while allowing controlled Priority `1` recovery probes (at most 1 per 3s) and closing on success.

### B. Selective AI Commentary (`apps/api/src/workers/commentary.ts`)
- Routine deliveries (dots, 1s, 2s, 3s, routine extras) immediately use grounded deterministic `buildFallbackCommentary(task)` (`source: 'fallback'`) with zero Groq calls.
- Important events (wickets, 4s, 6s, 50/100 milestones, legal over completions) request AI commentary at Priority `2`, subject to `AI_COMMENTARY_MIN_INTERVAL_MS` (default `15000 ms`) and circuit-breaker state.
- Queue is bounded (`MAX_QUEUE_SIZE = 20`) and coalesces/drops obsolete routine items first; ball persistence and WebSocket delivery are never blocked.

## 3. Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `GROQ_MODEL` | `qwen/qwen3.8-27b` | Active Groq model |
| `AI_COMMENTARY_MODE` | `selective` | `selective`, `important_only`, or `off` |
| `AI_COMMENTARY_MIN_INTERVAL_MS` | `15000` | Minimum interval between background AI commentary calls |
| `AI_CIRCUIT_BREAKER_THRESHOLD` | `2` | Consecutive `5xx`/timeouts before opening circuit (`429` opens immediately) |
| `AI_CIRCUIT_BREAKER_COOLDOWN_MS` | `60000` | Base circuit breaker cooldown (ms) |
| `AI_COORDINATOR_MAX_QUEUE` | `12` | Max queued AI requests |
| `AI_COORDINATOR_MAX_WAIT_MS` | `6000` | Max queue wait time (ms) |

## 4. Known Limitations & Production Deployment
- If `GROQ_API_KEY` is on a low-RPM/TPM free tier, heavy concurrent Companion traffic from multiple users can still hit `429` (handled gracefully with `503 provider_unavailable`, never fabricated).
- **Render Deployment**:
  - Push these changes to `origin main` and deploy `krikbuzz-live-api1`.
  - Optional tuning in Render Environment Variables: `AI_COMMENTARY_MODE=selective`, `AI_COMMENTARY_MIN_INTERVAL_MS=15000`, `AI_CIRCUIT_BREAKER_COOLDOWN_MS=60000`.
