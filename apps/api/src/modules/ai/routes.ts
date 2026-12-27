import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { AskMatchRequestSchema, CompanionAskRequestSchema } from '@krikbuzz/shared';
import { db } from '../../database/client.js';
import { matches } from '../../database/schema.js';
import { requireAuth } from '../../middleware/auth.js';
import { isAnyAiProviderConfigured } from '../../services/ai.js';
import { pubsub } from '../../services/pubsub.js';
import { answerMatchQuestion } from './ask-match.js';
import {
  askMatchCompanion,
  buildCompanionContext,
  generateCompanionSummary,
} from './companion.js';

export async function aiRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { id: string } }>('/api/matches/:id/ask', async (request, reply) => {
    const { id: matchId } = request.params;
    const parsed = AskMatchRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'ValidationError',
        message: 'Invalid question payload',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const matchExists = await db.query.matches.findFirst({
      where: eq(matches.id, matchId),
      columns: { id: true },
    });
    if (!matchExists) {
      return reply.code(404).send({ error: 'NotFound', message: 'Match not found.' });
    }

    const rlKey = `ask:${matchId}:${request.ip}`;
    const rl = await pubsub.checkRateLimit(rlKey, 20, 60);
    if (!rl.allowed) {
      return reply.code(429).send({
        error: 'RateLimited',
        message: 'Too many Ask the Match requests. Please wait a moment.',
        retryAfterSeconds: rl.retryAfterSeconds,
      });
    }

    const response = await answerMatchQuestion(matchId, parsed.data.question);
    return reply.code(200).send(response);
  });

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/companion/context',
    async (request, reply) => {
      const { id: matchId } = request.params;
      const context = await buildCompanionContext(matchId);
      if (!context) {
        return reply.code(404).send({ error: 'NotFound', message: `Match '${matchId}' not found.` });
      }
      return {
        context,
        aiAvailable: isAnyAiProviderConfigured(),
      };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/companion/ask',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id: matchId } = request.params;
      const parsed = CompanionAskRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'Invalid companion question payload',
          details: parsed.error.flatten().fieldErrors,
        });
      }

      const matchExists = await db.query.matches.findFirst({
        where: eq(matches.id, matchId),
        columns: { id: true },
      });
      if (!matchExists) {
        return reply.code(404).send({ error: 'NotFound', message: 'Match not found.' });
      }

      const rl = await pubsub.checkRateLimit(
        `companion:ask:${matchId}:${request.user!.id}`,
        20,
        60
      );
      if (!rl.allowed) {
        reply.header('Retry-After', String(rl.retryAfterSeconds));
        return reply.code(429).send({
          error: 'RateLimited',
          message: 'Companion rate limit reached. Please wait a moment.',
          retryAfterSeconds: rl.retryAfterSeconds,
        });
      }

      const result = await askMatchCompanion(
        matchId,
        parsed.data.question,
        parsed.data.history
      );
      return reply.code(result.statusCode).send(result.body);
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/companion/summary',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id: matchId } = request.params;
      const matchExists = await db.query.matches.findFirst({
        where: eq(matches.id, matchId),
        columns: { id: true },
      });
      if (!matchExists) {
        return reply.code(404).send({ error: 'NotFound', message: 'Match not found.' });
      }

      const rl = await pubsub.checkRateLimit(
        `companion:summary:${matchId}:${request.user!.id}`,
        10,
        60
      );
      if (!rl.allowed) {
        reply.header('Retry-After', String(rl.retryAfterSeconds));
        return reply.code(429).send({
          error: 'RateLimited',
          message: 'Too many summary requests. Please wait a moment.',
          retryAfterSeconds: rl.retryAfterSeconds,
        });
      }

      const result = await generateCompanionSummary(matchId);
      return reply.code(result.statusCode).send(result.body);
    }
  );
}
