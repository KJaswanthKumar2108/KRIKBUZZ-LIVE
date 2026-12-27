# Gemini Primary AI Provider Migration

## 1. Architecture
Krikbuzz Live uses an `AiProvider` abstraction (`apps/api/src/services/ai-provider.ts`) with **Google Gemini** (`GeminiProvider`, `@google/genai` SDK) as the primary AI provider and **Groq** (`GroqProvider`) as a controlled secondary fallback.

- **Primary**: `GeminiProvider` (`apps/api/src/services/gemini.ts`) using `@google/genai` (`3.12.0`) and `gemini-3.8-flash`.
- **Fallback**: `GroqProvider` (`apps/api/src/services/groq.ts`) using `qwen/qwen3.8-27b`, invoked **only** when `AI_FALLBACK_PROVIDER=groq`, `GROQ_API_KEY` is configured, and Gemini failed due to unavailability (`not_configured`, `rate_limited`, `provider_5xx`, `timeout`, `network_error`, `coordinator_skipped`).
- **Never falls back on `auth_error` or `bad_request`**: Authentication or malformed request bugs are recorded and surfaced honestly without masking them via fallback.

## 2. Model Choice & Verification
- Selected model: **`gemini-3.8-flash`** (verified current-generation Flash model with `responseMimeType: 'application/json'` and `responseSchema` structured output support in `@google/genai`).
- Structured output: Companion Ask and Companion Summary pass explicit `responseSchema` definitions (`COMPANION_ASK_SCHEMA`, `COMPANION_SUMMARY_SCHEMA`) using `@google/genai` `Type`.

## 3. Environment Variables & Separate Distributed Quotas
Gemini and Groq maintain **completely separate Redis key namespaces** (`ai:gemini:*` vs `ai:groq:*`), separate rolling-window RPM/TPM limiters, separate Priority 1 reservations, and separate circuit breakers:

| Variable | Default | Purpose |
|---|---|---|
| `AI_PROVIDER` | `gemini` | Primary AI provider (`gemini` or `groq`) |
| `AI_FALLBACK_PROVIDER` | `groq` | Secondary fallback (`groq`, `gemini`, or `none`) |
| `GEMINI_API_KEY` | *(empty)* | Server-side Google Gemini Developer API key |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Active Gemini model |
| `GEMINI_LIMITER_WINDOW_MS` | `60000` | Rolling quota window (ms) |
| `GEMINI_GLOBAL_RPM_BUDGET` | `15` | Application-configured Gemini RPM cap (not queried from Google account quota) |
| `GEMINI_P1_RPM_RESERVATION` | `6` | RPM reserved for Priority 1 (Companion Ask & Summary) |
| `GEMINI_GLOBAL_TPM_BUDGET` | `250000` | Application-configured Gemini TPM cap |
| `GEMINI_P1_TPM_RESERVATION` | `100000` | TPM reserved for Priority 1 |
| `GEMINI_TOKEN_SAFETY_MULTIPLIER` | `1.2` | Conservative input token estimation multiplier |
| `GROQ_API_KEY` | *(empty)* | Optional fallback Groq API key |
| `GROQ_MODEL` | `qwen/qwen3.8-27b` | Active Groq fallback model |

## 4. Retry & Circuit Breaker Behavior
- **HTTP 429**: Respects `Retry-After` / `retry in Xs` hints; opens that provider's Redis-shared circuit breaker immediately; Priority 2/3 never retries `429`.
- **HTTP 5xx**: Bounded exponential backoff + jitter (at most 1 retry for Priority 1 within timeout budget).
- **Auth errors (`401`/`403`)**: Zero retries, zero silent fallback.
- **Diagnostics**: `GET /api/admin/diagnostics` exposes `primaryProvider`, `fallbackProvider`, `activeModel`, per-provider `coordinator` budgets/usage/circuit states, `lastSuccessfulAt`, and `redisDistributedEnforcement` without exposing keys or prompts.

## 5. Rollback Instructions
To roll back to Groq-primary immediately without a code deploy, set in Render Environment Variables:
- `AI_PROVIDER=groq`
- `AI_FALLBACK_PROVIDER=none`
and restart the Render service.
