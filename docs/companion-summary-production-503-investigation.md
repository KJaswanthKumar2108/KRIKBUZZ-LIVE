# Companion Summary Production 503 Investigation

## 1. Root Cause Analysis

Live probing against `https://krikbuzz-live-api1.onrender.com`, local reproduction against `qwen/qwen3.8-27b`, and `ai_audit_logs` inspection identified **four compounding causes** behind intermittent `HTTP 503 ProviderUnavailable` responses on `POST /api/matches/:id/companion/summary` (and `companion/ask`) with zero API logs on Render:

1. **Silent failure swallowing (no Pino diagnostic logs)**:
   - `callGroq` (`apps/api/src/services/groq.ts`) only wrote error rows to PostgreSQL `ai_audit_logs` and never emitted Pino `logger.warn`/`logger.error` logs.
   - `generateCompanionSummary` (`apps/api/src/modules/ai/companion.ts`) never logged request start, provider HTTP status, error category, retry attempts, JSON parse errors, or Zod validation failures before returning `503 ProviderUnavailable`.
2. **No bounded retry on Groq `HTTP 429` (Rate Limit) or transient `HTTP 5xx`**:
   - On Render, the continuous `commentary` worker (every ~2.5s), `companion/ask`, and `companion/summary` share the same Groq API key. Back-to-back or concurrent calls triggered **`Groq HTTP 429`** (confirmed in local `ai_audit_logs`: `httpStatus: 429`, `durationMs: 192`).
   - `callGroq` previously retried **only** on `HTTP 400` in `jsonMode`, immediately failing on `429` and `5xx`.
3. **Oversized `matchContext` payload in Groq prompts**:
   - `buildCompanionContext` includes the full `matchPulse.history` array (up to 40 overs of per-over snapshots) and 10 `keyMoments`. Passing the entire `context` object into `askMatchCompanion` and `generateCompanionSummary` inflated prompt token usage and accelerated Groq TPM `429` throttling.
4. **Shared `AbortController` timer & strict array stringification**:
   - Re-using a single `AbortController` across a retry risked premature timeout if the first attempt consumed most of the budget.
   - `String(item)` on object-shaped array items in `phases`/`turningPoints`/`bowlingHighlights` could produce `"[object Object]"`.

## 2. Why Ask Could Succeed While Summary Failed (and Vice Versa)

Both `POST /api/matches/:id/companion/ask` and `POST /api/matches/:id/companion/summary` use the same `GROQ_MODEL` (`qwen/qwen3.8-27b`), `maxTokens: 900`, `timeoutMs: 8000`, `jsonMode: true`, and `Authorization: Bearer <GROQ_API_KEY>`. Because both send full `matchContext` payloads and share Groq's rate-limit bucket with the `commentary` worker, whichever call lands during a Groq TPM/RPM window collision receives `HTTP 429` and immediately fails with `503 ProviderUnavailable`.

## 3. Exact Source Files Changed

- `apps/api/src/services/groq.ts`:
  - Added bounded single retry for `HTTP 429` (respecting `Retry-After` up to `1500 ms`, else `600 ms`) and `HTTP 5xx`, using per-attempt `AbortController` deadlines bounded by `timeoutMs`.
  - Preserved `HTTP 400` -> prompt-enforced JSON fallback (`jsonModeFallback: true`).
  - Added structured Pino logs (`operationType`, `matchId`, `model`, `httpStatus`, `errorCategory`, `attempt`, `durationMs`) without logging API keys, JWTs, or prompts.
- `apps/api/src/modules/ai/companion.ts`:
  - Added `compactContextForPrompt()` to omit the multi-over `matchPulse.history` chart array from LLM prompts while preserving all live scoreboard, batter, bowler, recent-delivery, and current MatchPulse facts.
  - Added `toReadableStringList()` for safe array normalization before `CompanionSummaryResponseSchema.parse(...)`.
  - Added structured Pino logs in `generateCompanionSummary` for request start, `not_configured`, `provider_error`, `json_parse_error`, `zod_validation_error`, bounded `retryAttempt: 1`, and completion `durationMs`.
- `tests/unit/companion-summary-resilience.test.ts`:
  - Added 10 unit tests covering all 11 required failure, retry, validation, and secret-redaction scenarios.

## 4. Required Render Environment Variables

No new environment variables are required. Ensure Render (`krikbuzz-live-api1`) has:
- `GROQ_API_KEY=<valid Groq key>`
- `GROQ_MODEL=qwen/qwen3.8-27b`

## 5. Deployment & Production Verification Commands

1. Commit and push the changes to `origin main`, then deploy `krikbuzz-live-api1` on Render.
2. Verify in Render logs that `Companion summary request started`, `Groq completion request started`, and `Companion summary succeeded` appear with `model: "qwen/qwen3.8-27b"`.
3. Run live smoke verification against Render:
   ```powershell
   $signup = Invoke-RestMethod -Method Post -Uri "https://krikbuzz-live-api1.onrender.com/api/auth/signup" `
     -ContentType "application/json" `
     -Body (@{ name = "Judge Verify"; email = "judge-$(Get-Random)@example.com"; password = "Password123!" } | ConvertTo-Json)
   $headers = @{ Authorization = "Bearer $($signup.token)" }
   Invoke-RestMethod -Method Post -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo/companion/ask" -Headers $headers -ContentType "application/json" -Body '{"question":"Why is this team under pressure?","history":[]}'
   Invoke-RestMethod -Method Post -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo/companion/summary" -Headers $headers -ContentType "application/json" -Body '{}'
   ```
