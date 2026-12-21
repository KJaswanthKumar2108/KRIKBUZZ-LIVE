# Architecture

Krikbuzz Live is structured as an npm workspaces monorepo:
- `packages/shared`: Zod contracts, TypeScript DTOs, WebSocket event schemas, and prediction scoring rules shared identically between frontend and backend.
- `packages/cricket-engine`: Pure, deterministic T20 cricket scoring engine and weighted delivery simulator. Zero database or network dependencies.
- `apps/api`: Fastify HTTP + native `ws` WebSocket server, Drizzle ORM, PostgreSQL transactional outbox, Redis Pub/Sub, advisory-locked demo simulator, and Groq AI workers.
- `apps/web`: React + Vite PWA with Zustand + IndexedDB offline scorecard and gap-free WebSocket client manager.

## Key Engineering Trade-offs
1. **Transactional Outbox over Direct Publish**: Publishing to Redis before `COMMIT` risks phantom events on rollback; publishing after `COMMIT` without an outbox risks lost events on crash. The `event_outbox` table guarantees at-least-once delivery with a background sweeper.
2. **Subscribe-Before-Replay on WebSocket**: Querying PostgreSQL before subscribing to Redis creates a race window where balls committed during the query are missed. Subscribing and buffering first, then replaying `seq > since`, then flushing with cursor deduplication eliminates both gaps and duplicates.
3. **PostgreSQL Advisory Lock for Simulator**: Ensures only one API instance runs the `demo` simulator without requiring external leader election.
