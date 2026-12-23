# Krikbuzz AI Match Companion

## 1. Architecture
Krikbuzz AI Match Companion (`apps/api/src/modules/ai/companion.ts`, `apps/web/src/pages/CompanionPage.tsx`) provides context-aware tactical explanations and match summaries grounded strictly in committed PostgreSQL match data and MatchPulse AI metrics.

## 2. Backend Endpoints (`apps/api/src/modules/ai/routes.ts`)
- `GET /api/matches/:id/companion/context` — Returns live trusted `CompanionContext` + adaptive `suggestedQuestions` + `aiAvailable`.
- `POST /api/matches/:id/companion/ask` (Bearer JWT, 20 req / 60s per user) — Validates `{ question, history }` (max 6 turns), checks prompt injection & scope, passes trusted server context to Groq (`GROQ_MODEL`), returns structured `{ explanation, supportingFacts, recentEvents, outlook }`.
- `POST /api/matches/:id/companion/summary` (Bearer JWT, 10 req / 60s per user) — Generates grounded summary of scoring phases, turning points, and bowling highlights.

## 3. Grounding, Security & Provider Outage Handling
- Client-submitted scores or stats are never trusted; `buildCompanionContext` reads directly from `matches`, `match_state`, and committed `balls`.
- Out-of-scope questions (weather, injuries, pitch report, external career records, bookmaker odds) and prompt injections return `"I don't have verified information for that in the available match data."` (`provenance: "unsupported_question"`).
- If `GROQ_API_KEY` is missing or Groq times out (`6.5s`), endpoints return HTTP `503` (`provenance: "provider_unavailable"`) without fabricating an AI response, while keeping the live scorecard and deterministic `/api/matches/:id/ask` available.

## 4. Known Limitations
- Requires `GROQ_API_KEY` to generate natural-language Companion explanations and summaries.
