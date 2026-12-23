import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import {
  CHAT_RATE_LIMIT,
  CreateChatMessageRequestSchema,
  FAN_ENGAGEMENT_CONFIG,
  type WsChatEvent,
} from '@krikbuzz/shared';
import { db } from '../../database/client.js';
import { chatMessages, matches, users } from '../../database/schema.js';
import { requireAuth } from '../../middleware/auth.js';
import { pubsub } from '../../services/pubsub.js';
import { awardEngagementPoints } from '../arena/engagement.js';
import { moderateChatMessage } from './moderation.js';

export async function chatRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/matches/:id/chat', async (request, reply) => {
    const { id: matchId } = request.params;
    const matchExists = await db.query.matches.findFirst({
      where: eq(matches.id, matchId),
      columns: { id: true },
    });
    if (!matchExists) {
      return reply.code(404).send({ error: 'NotFound', message: 'Match not found.' });
    }

    const rows = await db
      .select({
        id: chatMessages.id,
        userId: chatMessages.userId,
        userName: users.name,
        text: chatMessages.text,
        createdAt: chatMessages.createdAt,
      })
      .from(chatMessages)
      .innerJoin(users, eq(users.id, chatMessages.userId))
      .where(eq(chatMessages.matchId, matchId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(50);

    return {
      messages: [...rows].reverse().map((m) => ({
        ...m,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  });

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/chat',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id: matchId } = request.params;
      const parsed = CreateChatMessageRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'Invalid chat message',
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

      // 5 messages per 10 seconds per authenticated user
      const rateLimit = await pubsub.checkRateLimit(
        `chat:${matchId}:${request.user!.id}`,
        CHAT_RATE_LIMIT.maxMessages,
        CHAT_RATE_LIMIT.windowSeconds
      );

      if (!rateLimit.allowed) {
        reply.header('Retry-After', String(rateLimit.retryAfterSeconds));
        return reply.code(429).send({
          error: 'RateLimited',
          message: `Rate limit exceeded. Maximum ${CHAT_RATE_LIMIT.maxMessages} messages per ${CHAT_RATE_LIMIT.windowSeconds} seconds.`,
          retryAfterSeconds: rateLimit.retryAfterSeconds,
        });
      }

      const mod = await moderateChatMessage(matchId, parsed.data.text);
      if (mod.decision === 'reject') {
        return reply.code(422).send({
          error: 'ModerationRejected',
          message: mod.reason || 'Your message was rejected by community moderation.',
          category: mod.category,
        });
      }

      const [saved] = await db
        .insert(chatMessages)
        .values({
          userId: request.user!.id,
          matchId,
          text: parsed.data.text,
          moderationStatus: 'approved',
        })
        .returning();

      const messageDto = {
        id: saved.id,
        userId: saved.userId,
        userName: request.user!.name,
        text: saved.text,
        createdAt: saved.createdAt.toISOString(),
      };

      const wsEvent: WsChatEvent = {
        type: 'chat',
        matchId,
        message: messageDto,
      };
      await pubsub.publish(matchId, wsEvent);

      // Cooldown-protected engagement points for approved chat participation
      const bucket = Math.floor(Date.now() / (FAN_ENGAGEMENT_CONFIG.chatCooldownSeconds * 1000));
      const award = await awardEngagementPoints(db, {
        userId: request.user!.id,
        matchId,
        actionType: 'chat_message',
        idempotencyKey: `chat:${matchId}:${request.user!.id}:${bucket}`,
        points: FAN_ENGAGEMENT_CONFIG.points.chatMessage,
      });
      for (const badge of award.newBadges) {
        await pubsub.publish(matchId, {
          type: 'fan_badge_awarded',
          matchId,
          userId: request.user!.id,
          badgeKey: badge.key,
          badgeName: badge.name,
        });
      }

      return reply.code(201).send({ message: messageDto });
    }
  );
}
