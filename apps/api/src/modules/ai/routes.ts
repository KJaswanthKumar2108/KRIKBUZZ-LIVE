import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { AskMatchRequestSchema } from '@krikbuzz/shared';
import { db } from '../../database/client.js';
import { matches } from '../../database/schema.js';
import { pubsub } from '../../services/pubsub.js';
import { answerMatchQuestion } from './ask-match.js';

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
}
