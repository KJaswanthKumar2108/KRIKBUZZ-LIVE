import Fastify from 'fastify';
import cors from '@fastify/cors';
import { env } from './config/env.js';
import { pool } from './database/client.js';
import { runMigrations } from './database/migrate.js';
import { ensureDemoMatchAndAdmin } from './database/seed.js';
import { authRoutes } from './modules/auth/routes.js';
import { matchRoutes } from './modules/matches/routes.js';
import { predictionRoutes } from './modules/predictions/routes.js';
import { chatRoutes } from './modules/chat/routes.js';
import { aiRoutes } from './modules/ai/routes.js';
import { alertRoutes } from './modules/alerts/routes.js';
import { fantasyRoutes } from './modules/fantasy/routes.js';
import { createArenaRoutes } from './modules/arena/routes.js';
import { createDiagnosticsRoutes } from './modules/ai/diagnostics.js';
import { pubsub } from './services/pubsub.js';
import { diagnoseRedisDns } from './services/redis-dns-diagnostic.js';
import { demoSimulator } from './simulator/demo-simulator.js';
import { realMatchSyncService } from './services/cricket-data/sync-service.js';
import { commentaryWorker } from './workers/commentary.js';
import { outboxPublisher } from './workers/outbox.js';
import { MatchWebSocketServer } from './websocket/server.js';
import { logger } from './utils/logger.js';

export async function buildServer() {
  const app = Fastify({
    logger: false,
    bodyLimit: 64 * 1024,
    trustProxy: true,
  });

  const allowedOrigins = env.FRONTEND_ORIGIN.split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
  await app.register(cors, {
    origin: (origin, cb) => {
      const normalizedOrigin = origin?.replace(/\/$/, '');
      if (
        !normalizedOrigin ||
        env.NODE_ENV !== 'production' ||
        allowedOrigins.includes('*') ||
        allowedOrigins.includes(normalizedOrigin)
      ) {
        cb(null, true);
        return;
      }
      cb(Object.assign(new Error('Not allowed by CORS'), { statusCode: 403 }), false);
    },
    credentials: true,
  });

  // Exact required health endpoint
  app.get('/api/health', async () => {
    return { status: 'ok' };
  });

  // Attach native WebSocket server to underlying HTTP server
  const wsServer = new MatchWebSocketServer(app.server);

  await app.register(authRoutes);
  await app.register(matchRoutes);
  await app.register(predictionRoutes);
  await app.register(chatRoutes);
  await app.register(aiRoutes);
  await app.register(alertRoutes);
  await app.register(fantasyRoutes);
  await app.register(createArenaRoutes((matchId) => wsServer.getMatchConnectionCount(matchId)));
  await app.register(createDiagnosticsRoutes(() => wsServer.getActiveConnectionCount()));

  app.setErrorHandler((error: unknown, _request, reply) => {
    logger.error({ err: error }, 'Unhandled request error');
    const errObj = error as { statusCode?: number; name?: string; message?: string };
    const statusCode = errObj.statusCode ?? 500;
    reply.code(statusCode).send({
      error: errObj.name || 'InternalServerError',
      message: statusCode >= 500 ? 'An unexpected server error occurred.' : (errObj.message ?? 'Request error'),
    });
  });

  return { app, wsServer };
}

async function start(): Promise<void> {
  try {
    await runMigrations();
    await ensureDemoMatchAndAdmin();
    await diagnoseRedisDns(env.REDIS_URL);
    await pubsub.init();

    const { app, wsServer } = await buildServer();

    outboxPublisher.start();
    await demoSimulator.start();
    realMatchSyncService.start();

    await app.listen({ port: env.PORT, host: env.HOST });
    logger.info({ port: env.PORT, host: env.HOST }, 'Krikbuzz Live API listening');

    const shutdown = async (signal: string) => {
      logger.info({ signal }, 'Shutting down Krikbuzz Live API gracefully');
      realMatchSyncService.stop();
      await demoSimulator.stop();
      outboxPublisher.stop();
      commentaryWorker.stop();
      await wsServer.close();
      await app.close();
      await pubsub.close();
      await pool.end();
      process.exit(0);
    };

    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
  } catch (err) {
    logger.error({ err }, 'Failed to start Krikbuzz Live API');
    process.exit(1);
  }
}

// Only start server when executed directly
if (process.argv[1] && (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'))) {
  void start();
}
