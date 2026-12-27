import type { FastifyInstance } from 'fastify';
import { desc, eq, sql } from 'drizzle-orm';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { env } from '../../config/env.js';
import { checkDatabaseHealth, db } from '../../database/client.js';
import { balls, matchState } from '../../database/schema.js';
import { requireAdmin } from '../../middleware/auth.js';
import { isGroqConfigured } from '../../services/groq.js';
import { aiCoordinator } from '../../services/ai-coordinator.js';
import { pubsub } from '../../services/pubsub.js';
import { demoSimulator } from '../../simulator/demo-simulator.js';
import { commentaryWorker } from '../../workers/commentary.js';
import { outboxPublisher } from '../../workers/outbox.js';

export function createDiagnosticsRoutes(getWsConnections: () => number) {
  return async function diagnosticsRoutes(app: FastifyInstance): Promise<void> {
    app.get('/api/admin/diagnostics', { preHandler: requireAdmin }, async () => {
      const [dbHealth, redisHealth, pendingOutbox, stateRow, latestBall] = await Promise.all([
        checkDatabaseHealth(),
        pubsub.getHealth(),
        outboxPublisher.getPendingCount(),
        db.query.matchState.findFirst({
          where: eq(matchState.matchId, DEMO_MATCH_ID),
          columns: { engineState: true, updatedAt: true },
        }),
        db
          .select({ seq: balls.seq, createdAt: balls.createdAt })
          .from(balls)
          .where(eq(balls.matchId, DEMO_MATCH_ID))
          .orderBy(desc(balls.seq))
          .limit(1),
      ]);

      const engineSeq =
        (stateRow?.engineState as { lastSeq?: number } | undefined)?.lastSeq ??
        latestBall[0]?.seq ??
        0;

      return {
        timestamp: new Date().toISOString(),
        currentSeq: engineSeq,
        lastEventTimestamp: latestBall[0]?.createdAt.toISOString() ?? null,
        simulator: demoSimulator.getStatus(),
        websocket: {
          activeConnections: getWsConnections(),
        },
        outbox: {
          pendingEvents: pendingOutbox,
        },
        commentaryWorker: commentaryWorker.getStats(),
        redis: redisHealth,
        database: dbHealth,
        ai: {
          groqConfigured: isGroqConfigured(),
          model: env.GROQ_MODEL,
          coordinator: aiCoordinator.getDiagnostics(),
        },
        uptimeSeconds: Math.floor(process.uptime()),
      };
    });
  };
}
