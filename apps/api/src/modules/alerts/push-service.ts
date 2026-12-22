import * as webpush from 'web-push';
import { eq, inArray } from 'drizzle-orm';
import type { AlertPushPayload } from '@krikbuzz/shared';
import type { AppliedDeliveryResult, MatchEngineState } from '@krikbuzz/cricket-engine';
import { env } from '../../config/env.js';
import { db } from '../../database/client.js';
import {
  alertDeliveries,
  matchAlertSubscriptions,
  notificationPreferences,
  pushSubscriptions,
} from '../../database/schema.js';
import { logger } from '../../utils/logger.js';
import { detectMatchAlerts, type DetectedAlert } from './detector.js';

export type PushSender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string
) => Promise<void>;

let vapidInitialized = false;

export function isVapidConfigured(): boolean {
  return Boolean(
    env.VAPID_PUBLIC_KEY &&
      env.VAPID_PUBLIC_KEY.trim().length > 0 &&
      env.VAPID_PRIVATE_KEY &&
      env.VAPID_PRIVATE_KEY.trim().length > 0
  );
}

function ensureVapidConfigured(): boolean {
  if (!isVapidConfigured()) return false;
  if (!vapidInitialized) {
    webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    vapidInitialized = true;
  }
  return true;
}

const defaultPushSender: PushSender = async (subscription, payload) => {
  await webpush.sendNotification(subscription, payload, { TTL: 60 });
};

function isCategoryEnabled(
  prefs: typeof notificationPreferences.$inferSelect | undefined,
  key: DetectedAlert['preferenceKey']
): boolean {
  // Sensible defaults match NotificationPreferencesSchema defaults if row hasn't been created yet
  const defaults = {
    enabled: true,
    wickets: true,
    sixes: true,
    fours: false,
    milestones: true,
    overs: false,
    inningsBreaks: true,
    matchResults: true,
  };
  const effective = prefs ?? defaults;
  if (!effective.enabled) return false;
  return Boolean(effective[key]);
}

export async function dispatchAlertsForDelivery(
  prevState: MatchEngineState,
  applied: AppliedDeliveryResult,
  pushSender: PushSender = defaultPushSender
): Promise<{ processed: number; sent: number; failed: number }> {
  const alerts = detectMatchAlerts(prevState, applied);
  if (alerts.length === 0) {
    return { processed: 0, sent: 0, failed: 0 };
  }

  let totalProcessed = 0;
  let totalSent = 0;
  let totalFailed = 0;

  for (const alert of alerts) {
    try {
      // Idempotency guard: only first worker inserts event_key
      const inserted = await db
        .insert(alertDeliveries)
        .values({
          eventKey: alert.eventKey,
          matchId: alert.matchId,
          ballSeq: alert.ballSeq,
          eventType: alert.eventType,
          payload: alert.payload,
          sentCount: 0,
          failedCount: 0,
        })
        .onConflictDoNothing()
        .returning({ id: alertDeliveries.id });

      if (inserted.length === 0) {
        continue;
      }

      totalProcessed += 1;
      const deliveryId = inserted[0].id;

      // Skip actual Web Push network calls if VAPID keys are not configured
      if (pushSender === defaultPushSender && !ensureVapidConfigured()) {
        continue;
      }

      const subscribers = await db
        .select({
          subId: pushSubscriptions.id,
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
          prefs: notificationPreferences,
        })
        .from(matchAlertSubscriptions)
        .innerJoin(
          pushSubscriptions,
          eq(pushSubscriptions.userId, matchAlertSubscriptions.userId)
        )
        .leftJoin(
          notificationPreferences,
          eq(notificationPreferences.userId, matchAlertSubscriptions.userId)
        )
        .where(eq(matchAlertSubscriptions.matchId, alert.matchId));

      const eligible = subscribers.filter((s) =>
        isCategoryEnabled(s.prefs ?? undefined, alert.preferenceKey)
      );

      if (eligible.length === 0) continue;

      const payloadJson = JSON.stringify(alert.payload satisfies AlertPushPayload);
      const expiredIds: string[] = [];
      let sentCount = 0;
      let failedCount = 0;

      await Promise.all(
        eligible.map(async (sub) => {
          try {
            await pushSender(
              {
                endpoint: sub.endpoint,
                keys: { p256dh: sub.p256dh, auth: sub.auth },
              },
              payloadJson
            );
            sentCount += 1;
          } catch (err: unknown) {
            failedCount += 1;
            const statusCode = (err as { statusCode?: number })?.statusCode;
            if (statusCode === 404 || statusCode === 410) {
              expiredIds.push(sub.subId);
            } else {
              logger.warn(
                { statusCode, eventKey: alert.eventKey },
                'Web Push delivery failed for subscription'
              );
            }
          }
        })
      );

      if (expiredIds.length > 0) {
        await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, expiredIds));
        logger.info({ count: expiredIds.length }, 'Removed expired push subscriptions');
      }

      await db
        .update(alertDeliveries)
        .set({ sentCount, failedCount })
        .where(eq(alertDeliveries.id, deliveryId));

      totalSent += sentCount;
      totalFailed += failedCount;
    } catch (err) {
      logger.error({ err, eventKey: alert.eventKey }, 'Alert dispatch failed safely');
    }
  }

  return { processed: totalProcessed, sent: totalSent, failed: totalFailed };
}
