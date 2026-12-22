import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import {
  DeletePushSubscriptionSchema,
  NotificationPreferencesSchema,
  PushSubscriptionInputSchema,
  UpdateNotificationPreferencesSchema,
} from '@krikbuzz/shared';
import { env } from '../../config/env.js';
import { db } from '../../database/client.js';
import {
  matchAlertSubscriptions,
  matches,
  notificationPreferences,
  pushSubscriptions,
} from '../../database/schema.js';
import { requireAuth } from '../../middleware/auth.js';
import { isVapidConfigured } from './push-service.js';

export async function alertRoutes(app: FastifyInstance): Promise<void> {
  // Public capability check — exposes ONLY public VAPID key, never private key
  app.get('/api/alerts/capability', async () => {
    const pushAvailable = isVapidConfigured();
    return {
      pushAvailable,
      vapidPublicKey: pushAvailable ? env.VAPID_PUBLIC_KEY : null,
      reason: pushAvailable
        ? undefined
        : 'Web Push VAPID keys are not configured on the server.',
    };
  });

  app.get('/api/alerts/preferences', { preHandler: requireAuth }, async (request) => {
    const userId = request.user!.id;

    const [prefsRow, matchSubs, deviceSubs] = await Promise.all([
      db.query.notificationPreferences.findFirst({
        where: eq(notificationPreferences.userId, userId),
      }),
      db
        .select({ matchId: matchAlertSubscriptions.matchId })
        .from(matchAlertSubscriptions)
        .where(eq(matchAlertSubscriptions.userId, userId)),
      db
        .select({ endpoint: pushSubscriptions.endpoint })
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId)),
    ]);

    const preferences = NotificationPreferencesSchema.parse(prefsRow ?? {});
    return {
      preferences,
      subscribedMatchIds: matchSubs.map((m) => m.matchId),
      subscriptionCount: deviceSubs.length,
    };
  });

  app.put('/api/alerts/preferences', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = UpdateNotificationPreferencesSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'ValidationError',
        message: 'Invalid notification preferences payload',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const userId = request.user!.id;
    const existing = await db.query.notificationPreferences.findFirst({
      where: eq(notificationPreferences.userId, userId),
    });

    const merged = NotificationPreferencesSchema.parse({
      ...(existing ?? {}),
      ...parsed.data,
    });

    const [saved] = await db
      .insert(notificationPreferences)
      .values({
        userId,
        ...merged,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: notificationPreferences.userId,
        set: {
          ...merged,
          updatedAt: new Date(),
        },
      })
      .returning();

    return {
      preferences: NotificationPreferencesSchema.parse(saved),
    };
  });

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/alerts/subscribe',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id: matchId } = request.params;
      const matchExists = await db.query.matches.findFirst({
        where: eq(matches.id, matchId),
        columns: { id: true },
      });
      if (!matchExists) {
        return reply.code(404).send({ error: 'NotFound', message: `Match '${matchId}' not found.` });
      }

      await db
        .insert(matchAlertSubscriptions)
        .values({
          userId: request.user!.id,
          matchId,
        })
        .onConflictDoNothing();

      return reply.code(201).send({ subscribed: true, matchId });
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/matches/:id/alerts/subscribe',
    { preHandler: requireAuth },
    async (request) => {
      const { id: matchId } = request.params;
      await db
        .delete(matchAlertSubscriptions)
        .where(
          and(
            eq(matchAlertSubscriptions.userId, request.user!.id),
            eq(matchAlertSubscriptions.matchId, matchId)
          )
        );
      return { subscribed: false, matchId };
    }
  );

  app.post('/api/alerts/subscriptions', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = PushSubscriptionInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'ValidationError',
        message: 'Invalid Web Push subscription payload',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const userId = request.user!.id;
    const { endpoint, keys, userAgent } = parsed.data;

    await db
      .insert(pushSubscriptions)
      .values({
        userId,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        userAgent: userAgent ?? null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: {
          userId,
          p256dh: keys.p256dh,
          auth: keys.auth,
          userAgent: userAgent ?? null,
          updatedAt: new Date(),
        },
      });

    return reply.code(201).send({ subscribed: true, endpoint });
  });

  app.delete('/api/alerts/subscriptions', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = DeletePushSubscriptionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'ValidationError',
        message: 'Valid push subscription endpoint is required',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, request.user!.id),
          eq(pushSubscriptions.endpoint, parsed.data.endpoint)
        )
      );

    return { removed: true, endpoint: parsed.data.endpoint };
  });
}
