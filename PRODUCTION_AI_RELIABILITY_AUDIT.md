# Krikbuzz Live — Production AI Reliability & Circuit-Breaker Audit

**Audit Mode:** Read-Only (zero source files modified, no Render env changes, no circuit resets, no commits/deploys)  
**Date:** 2026-12-27

---

## 1. Executive Summary

Both `geminiCoordinator` (`circuitOpen=true`, `lastErrorCategory=timeout`, `consecutiveFailures=2`) and `groqCoordinator` (`circuitOpen=true`, `lastErrorCategory=rate_limited`, `consecutiveFailures=2`) opened due to **caller deadline mismatches** combined with **background fallback spillover**:

1. **Gemini (`timeout`)**: Background callers (`commentary.ts` at `4500 ms`, `moderation.ts` at `4000 ms`, `ask-match.ts` at `4500 ms`) enforce tight request deadlines. Two consecutive `AbortController` timeouts trip `AI_CIRCUIT_BREAKER_THRESHOLD=2` and open Gemini's circuit for `60s+`.
2. **Groq (`rate_limited`)**: When Gemini times out or is circuit-open (`coordinator_skipped`), `executeWithProviderFallback` forwards those background P2 requests to Groq (`qwen/qwen3.8-27b`, 10 RPM / 8,000 TPM), which hits HTTP `429` and opens Groq's circuit.
3. **Real Cricket Ingestion Impact**: **None.** `apps/api/src/services/cricket-data/` has zero dependencies on Gemini, Groq, or `AiCoordinator`. Only AI-dependent features are affected, while commentary and innings summaries fall back deterministically (`285/302` commentary balls).

---

## 2. Detailed Findings & Evidence

### A. Gemini Timeouts (`lastErrorCategory=timeout`, `consecutiveFailures=2`)
- **Caller Deadlines (`apps/api/src`)**:
  - `workers/commentary.ts:223` — `timeoutMs: 4500` (P2)
  - `modules/chat/moderation.ts:86` — `timeoutMs: 4000` (P2)
  - `modules/ai/ask-match.ts:297` — `timeoutMs: 4500` (P1)
  - `workers/innings-summary.ts:80` — `timeoutMs: 6000` (P2)
  - `modules/ai/companion.ts` — `timeoutMs: 8000` (P1)
- **Root Cause**: `GeminiProvider.complete` ([gemini.ts:198-241](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/gemini.ts#L198-L241)) creates an `AbortController` bounded by `options.timeoutMs`. Any Gemini response slower than `4.0–4.5 s` (or any Render instance still running `gemini-3.8-flash` / `GEMINI_THINKING_LEVEL=LOW` instead of `gemini-3.5-flash-lite` / `NONE`) aborts cleanly as `timeout` (`AbortError`), rather than a DNS/TLS failure. Two consecutive timeouts reach `AI_CIRCUIT_BREAKER_THRESHOLD=2` and open `ai:gemini:cb:open_until`.

### B. Groq Rate Limits & `Retry-After` ([groq.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/groq.ts))
- **Classification**: HTTP `429` is classified as `rate_limited` (`groq.ts:361-362`).
- **`Retry-After` Handling**:
  - Reads numeric `retry-after` header (`Number(res.headers.get('retry-after') ?? '0') * 1000`).
  - **Gap 1**: Unlike `GeminiProvider`, `groq.ts:276-306` still runs retries *outside* `groqCoordinator.execute(...)`, so a P1 `429` or `5xx` retry **double-charges** Groq's RPM/TPM reservation.
  - **Gap 2**: When Gemini fails on P2 commentary (`timeout` or `coordinator_skipped`), `executeWithProviderFallback` ([ai-provider.ts:90](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/ai-provider.ts#L90)) sends P2 commentary to Groq, competing with P1 user requests for Groq's 10 RPM / 8,000 TPM budget.

### C. Fallback & Half-Open Recovery ([ai-coordinator.ts](file:///c:/MY%20PROGRAMMING/krikbuzz-live/apps/api/src/services/ai-coordinator.ts#L411-L460))
- **Fallback When Gemini Is Circuit-Open**: `GeminiProvider` returns `errorCategory: 'coordinator_skipped'`, which is eligible for fallback (`NON_FALLBACK_CATEGORIES` only blocks `auth_error` and `bad_request`), so Groq is attempted.
- **Half-Open Probe**:
  - While `openUntil > now`, `priority === 1` requests can acquire a distributed half-open probe lock (`SET <prefix>:cb:probe '1' PX 3000 NX`, 1 probe per 3s). `priority >= 2` requests cannot probe.
  - **Risk**: If no P1 traffic arrives after `openUntil` expires, the circuit closes on the next request; however, if P1 probes occur while Render is using a slow model/thinking config or 4.5s timeout, failed probes increment `localFailures` and escalate cooldown (`60s -> 120s -> 240s -> 300s`).

### D. Commentary Frequency & Quota Consumption
- `commentary.ts` only calls AI for `important` deliveries and is throttled by `AI_COMMENTARY_MIN_INTERVAL_MS=30000` (30s).
- Diagnostics (`processedCount=302`, `llmCount=18`, `fallbackCount=285`, `queueDepth=0`) confirm commentary is **not** flooding every ball (~94% deterministic fallback). The issue is `timeoutMs: 4500` tripping Gemini's circuit and spilling P2 commentary onto Groq.

---

## 3. Recommended Safe Configuration & Code Adjustments (No Quota Increases)

1. **Verify Render Env Vars**: Confirm Render has `GEMINI_MODEL=gemini-3.5-flash-lite` and `GEMINI_THINKING_LEVEL=NONE` (matching the live-verified configuration).
2. **Give AI Callers Realistic Deadlines**: Increase `timeoutMs` on `commentary.ts` (`4500 -> 8000`, background async worker never blocks live balls), `ask-match.ts` (`4500 -> 10000`), and `moderation.ts` (`4000 -> 7000`) in a future PR so normal 4–6s Gemini responses do not trip the circuit as false `timeout` failures.
3. **Skip Groq Fallback for Background Commentary (`priority >= 2`)**: When Gemini is unavailable/circuit-open for `commentary`, use the instant deterministic `buildFallbackCommentary(task)` immediately instead of burning Groq's 10 RPM fallback quota meant for P1 Companion/Ask requests.
4. **Move `groq.ts` Retry Inside Single `groqCoordinator.execute()`**: Match `GeminiProvider` so Groq retries do not double-charge RPM/TPM.
5. **Increase `AI_CIRCUIT_BREAKER_THRESHOLD` Slightly (e.g. `2 -> 3` or `4` for timeouts)**: Prevents 2 isolated slow responses from locking out Gemini for 60s+.
