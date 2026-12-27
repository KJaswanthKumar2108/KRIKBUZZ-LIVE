# Groq Quota, AI Priority Reservation & Companion Reliability — Remediation Report

## 1. Root Cause
All Groq callers (`CommentaryWorker`, `generateInningsSummary`, `askMatchCompanion`, `generateCompanionSummary`) share a single Groq key and `qwen/qwen3.8-27b` quota (**10 RPM**, **8,000 TPM**). Background commentary and retries competed with user-facing Companion requests, triggering `HTTP 429` rate limits and causing Companion Summary/Ask to return `503 ProviderUnavailable`.

## 2. Existing Implementation Audit
- `apps/api/src/services/ai-coordinator.ts`: Had a local priority queue, shared circuit breaker, and commentary interval gate, **but** lacked a shared rolling-window RPM/TPM limiter and Priority 1 capacity reservation.
- `apps/api/src/services/groq.ts`: Enforced circuit breaker and retries, **but** did not estimate/reserve/reconcile token usage or meter retries individually against a global RPM/TPM budget.
- `apps/api/src/workers/commentary.ts`: Correctly skipped routine balls and kept deterministic fallback, while relying on coordinator throttling for important events.
- `apps/api/src/modules/ai/diagnostics.ts`: Exposed `commentaryWorker.getStats()`, now also exposes `ai.coordinator` diagnostics safely.

## 3. Changes Made
- `apps/api/src/config/env.ts` & `.env.example`: Added `AI_LIMITER_WINDOW_MS`, `AI_GLOBAL_RPM_BUDGET`, `AI_P1_RPM_RESERVATION`, `AI_GLOBAL_TPM_BUDGET`, `AI_P1_TPM_RESERVATION`, `AI_TOKEN_SAFETY_MULTIPLIER`, `AI_LIMITER_KEY_PREFIX`, and updated `AI_COMMENTARY_MIN_INTERVAL_MS` default to `30000`.
- `apps/api/src/services/ai-coordinator.ts`: Added atomic Redis Lua rolling-window RPM & TPM quota (`ACQUIRE_QUOTA_LUA` using Redis `TIME`), Priority 1 reservation, `RECONCILE_TOKENS_LUA` for actual `total_tokens` reconciliation, `RELEASE_UNSENT_LUA`, `estimateRequestTokens()`, and conservative local fallback when Redis is unavailable.
- `apps/api/src/services/groq.ts`: Metered every individual HTTP attempt to Groq, added token estimation + `usage.total_tokens` reconciliation, and added structured Pino observability (`rpmRemaining`, `estimatedTokens`, `actualTokens`, `enforcementMode`, `rejectionReason`, `circuitState`, `providerLatencyMs`).
- `apps/api/src/modules/ai/diagnostics.ts`: Exposed non-secret `ai.coordinator` diagnostics on `/api/admin/diagnostics`.
- `tests/unit/ai-coordinator.test.ts` & `tests/integration/redis-multi-instance.test.ts`: Added RPM, TPM, Priority 1 reservation, token reconciliation, circuit breaker, local-fallback, and two-instance Redis quota tests.

## 4. RPM & TPM Enforcement Design
- **Global RPM Budget**: `6` requests per rolling `60,000 ms` window (below Groq's `10` RPM hard cap), tracked in a Redis ZSET using Redis server `TIME`.
- **Global TPM Budget**: `6,000` tokens per rolling `60,000 ms` window (below Groq's `8,000` TPM hard cap).
- **Token Estimation & Limitations**: Input tokens are conservatively estimated as `ceil((systemChars + userChars) / 3.5 * AI_TOKEN_SAFETY_MULTIPLIER) + maxTokens` before dispatch, then reconciled to `usage.total_tokens` when Groq returns usage metadata. This is a heuristic pre-flight estimate (exact BPE tokenization is not bundled) and is documented as such.

## 5. Priority Reservation Behavior
- **Priority 1 (Companion Ask & Summary)**: Can access the full `6` RPM / `6,000` TPM budget, including the reserved `3` RPM / `3,000` TPM.
- **Priority 2 (Important commentary & innings summaries)**: Strictly capped at unreserved capacity (`globalRpmBudget - p1RpmReservation = 3` RPM; `globalTpmBudget - p1TpmReservation = 3,000` TPM).
- **Priority 3 (Routine commentary)**: Never calls Groq; uses immediate deterministic `buildFallbackCommentary()`.

## 6. Redis Distributed Enforcement
- `ACQUIRE_QUOTA_LUA`, `RECONCILE_TOKENS_LUA`, `OPEN_CIRCUIT_LUA`, and `SET ... NX PX` execute atomically in Redis so concurrent API instances share one RPM/TPM budget, one circuit breaker, and one commentary cooldown.
- When Redis is unavailable, `AiCoordinator` falls back to local in-memory rolling windows and honestly reports `enforcementMode: "local_fallback"`.

## 7. Circuit-Breaker Behavior
- Opens immediately on `HTTP 429` or `AI_CIRCUIT_BREAKER_THRESHOLD` (`2`) consecutive failures using exponential backoff + jitter (`60,000 ms` base up to `300,000 ms`).
- Blocks Priority 2/3 background requests while open; permits at most one Priority 1 recovery probe every `3,000 ms` across instances; closes automatically on success.

## 8. Commentary & Companion Behavior
- Routine deliveries receive immediate grounded deterministic commentary (`source: 'fallback'`).
- Important events request AI at Priority 2 (subject to `30s` interval gate + unreserved quota + circuit breaker) and fall back cleanly without blocking ball persistence or WebSockets.
- Companion Ask & Summary never fabricate AI output on `429`/quota exhaustion; they return `503 ProviderUnavailable` while live scorecards and MatchPulse remain available.

## 9. Remaining Limitations
- External Redis multi-instance tests in `tests/integration/redis-multi-instance.test.ts` require a reachable `REDIS_URL` and skip locally when `localhost:6379` is down.
- Production verification on `https://krikbuzz-live-api1.onrender.com` remains pending until these changes are committed, pushed, and deployed to Render.

## 10. Exact Render Environment Variables (Manual)
Set/verify on Render (`krikbuzz-live-api1`):
- `GROQ_MODEL=qwen/qwen3.8-27b`
- `AI_COMMENTARY_MODE=selective`
- `AI_COMMENTARY_MIN_INTERVAL_MS=30000`
- `AI_CIRCUIT_BREAKER_THRESHOLD=2`
- `AI_CIRCUIT_BREAKER_COOLDOWN_MS=60000`
- `AI_COORDINATOR_MAX_QUEUE=12`
- `AI_COORDINATOR_MAX_WAIT_MS=6000`
- `AI_LIMITER_WINDOW_MS=60000`
- `AI_GLOBAL_RPM_BUDGET=6`
- `AI_P1_RPM_RESERVATION=3`
- `AI_GLOBAL_TPM_BUDGET=6000`
- `AI_P1_TPM_RESERVATION=3000`
- `AI_TOKEN_SAFETY_MULTIPLIER=1.2`
- `AI_LIMITER_KEY_PREFIX=ai`

## 11. Deployment & Verification Steps
1. Review and commit/push changes to `origin main`.
2. Deploy `krikbuzz-live-api1` on Render.
3. Follow `docs/GROQ_QUOTA_PRODUCTION_VERIFICATION.md` to verify `/api/health`, `/api/admin/diagnostics`, Companion Ask/Summary, and live match progression.
