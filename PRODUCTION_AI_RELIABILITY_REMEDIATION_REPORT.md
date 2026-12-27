# Krikbuzz Live — Production AI Reliability Remediation Report

**Date:** 2026-12-27  
**Repository:** `C:\MY PROGRAMMING\krikbuzz-live` (`main` after `190f7fd`, uncommitted locally for review)

---

## 1. Root Causes Addressed

1. **Aggressive Operation Deadlines**: `commentary.ts` (`4500ms`), `ask-match.ts` (`4500ms`), and `moderation.ts` (`4000ms`) aborted normal Gemini responses prematurely, opening `geminiCoordinator` after 2 consecutive `timeout` failures.
2. **Background P2 Spillover Into Groq**: When Gemini was unavailable or circuit-open, `executeWithProviderFallback` forwarded P2 background `commentary` to Groq (`qwen/qwen3.8-27b`), exhausting Groq's 10 RPM / 8,000 TPM budget and tripping Groq's circuit breaker.
3. **Groq Retry Double-Charging**: `groq.ts` executed retries *outside* `groqCoordinator.execute(...)`, consuming 2 RPM/TPM reservations per retried request.

---

## 2. Files Changed

- [commentary.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/workers/commentary.ts): Updated commentary AI `timeoutMs` from `4500ms` to `8000ms`.
- [ask-match.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/modules/ai/ask-match.ts): Updated Ask the Match `timeoutMs` from `4500ms` to `10000ms`.
- [moderation.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/modules/chat/moderation.ts): Updated chat moderation `timeoutMs` from `4000ms` to `7000ms`.
- [ai-provider.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/ai-provider.ts): Skips secondary Groq fallback when `operationType === 'commentary'` and `priority >= 2` so commentary uses deterministic fallback without draining P1 Groq quota.
- [groq.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/groq.ts): Moved all retries (HTTP `400` jsonMode fallback, `429` with `Retry-After`, `5xx`) inside a single `groqCoordinator.execute(...)` reservation, bounded by `deadlineMs`, with zero retries on `401`/`403`.
- [ai-reliability-remediation.test.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/tests/unit/ai-reliability-remediation.test.ts): Added unit tests covering all 9 remediation requirements.

---

## 3. Provider Fallback Behaviour (Before vs. After)

| Operation | Priority | Before | After |
| --- | --- | --- | --- |
| Companion Ask / Summary | P1 | Gemini -> Groq fallback | Gemini -> Groq fallback (preserved) |
| Ask the Match | P1 | Groq (`4500ms` timeout) | Groq (`10000ms` timeout) |
| Important Commentary | P2 | Gemini (`4500ms`) -> **Groq fallback** -> deterministic | Gemini (`8000ms`) -> **deterministic fallback directly** (Groq quota preserved) |
| Routine Commentary | P3 | Deterministic only | Deterministic only |

---

## 4. Quota Accounting & Circuit-Breaker Behaviour

- **Single Reservation per Logical Request**: Both `GeminiProvider` and `callGroq` now execute bounded retries inside one `coordinator.execute(...)` call, charging RPM once and reconciling actual `totalTokens` / `total_tokens` on success without releasing conservative reservations on provider-reaching failures.
- **Independent Circuits & Half-Open Recovery**: `geminiCoordinator` (`ai:gemini`) and `groqCoordinator` (`ai:groq`) remain isolated. While open, `priority >= 2` is skipped immediately while `priority === 1` admits a single distributed Redis half-open probe (`ai:<provider>:cb:probe`, `PX 3000 NX`) and closes the circuit on success.

---

## 5. Remaining Risks

1. Render must still be verified to have `GEMINI_MODEL=gemini-3.5-flash-lite` and `GEMINI_THINKING_LEVEL=NONE` configured (otherwise `env.ts` defaults `gemini-3.8-flash` / `LOW` remain slower).
2. Existing production circuits open before deploy will naturally close once their Redis cooldown expires or after a successful P1 probe following deployment.
