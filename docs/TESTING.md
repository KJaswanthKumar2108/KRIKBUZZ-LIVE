# Testing & Verification

- **Unit Tests (`npm run test:unit`)**: Vitest tests for `cricket-engine` (legal/illegal balls, run rate, strike rotation, wickets, innings transitions, match loop), prediction bucket scoring, chat moderation, and Ask the Match classification.
- **API Contract Tests (`npm run test:contract`)**: Fastify `inject` tests verifying `/api/health`, signup/login, role enforcement (`401`/`403`), `/api/matches`, `/api/matches/demo/balls`, and `/api/matches/demo/ask`.
- **Integration Tests (`npm run test:integration`)**: Live WebSocket + PostgreSQL test that deliberately commits deliveries during the replay window to verify gap-free, ordered, deduplicated delivery.
- **50-Client Load Test (`npm run test:load`)**: Connects 50 WebSocket clients, measures p50/p95/p99 delivery latency, disconnects 10 clients mid-stream, reconnects them with `since=<lastSeq>`, and writes `tests/load/report.json`.
