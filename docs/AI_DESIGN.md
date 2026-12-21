# AI Design & Grounding

## Configuration
- `GROQ_API_KEY`: Groq API key (optional in dev; deterministic fallbacks active if omitted).
- `GROQ_MODEL`: Configurable model identifier (default `llama-3.3-70b-versatile`).

## Subsystems
1. **Asynchronous Ball Commentary**: Bounded queue (max 50) + worker concurrency (2). Receives ONLY delivery facts (`batter`, `bowler`, `runsBat`, `extras`, `extraType`, `wicket`). Never blocks the ball commit transaction or WebSocket broadcast.
2. **Grounded Ask the Match**: Controlled intent classifier + parameterised PostgreSQL/state queries. No LLM-generated SQL. Returns `insufficient_data` or `unsupported_question` when facts are missing or out-of-scope.
3. **Hybrid Fan Chat Moderation**: Stage 1 deterministic regex/injection/spam filter + Stage 2 Groq structured JSON moderation. Returns `HTTP 422` on rejection without exposing internal prompts.
4. **Innings Summary**: Generated asynchronously at innings end from authoritative batting/bowling stats.
