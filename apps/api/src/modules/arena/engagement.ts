import { and, eq, inArray, sql } from 'drizzle-orm';
import { FAN_ENGAGEMENT_CONFIG } from '@krikbuzz/shared';
import { db } from '../../database/client.js';
import {
  fanActivity,
  fanBadges,
  fanEngagementLedger,
  matchReactions,
  predictions,
} from '../../database/schema.js';
import { pubsub } from '../../services/pubsub.js';
import { logger } from '../../utils/logger.js';

type DbOrTx = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function awardEngagementPoints(
  executor: DbOrTx,
  params: {
    userId: string;
    matchId: string;
    actionType: 'poll_vote' | 'poll_create' | 'chat_message' | 'reaction';
    idempotencyKey: string;
    points: number;
  }
): Promise<{ awarded: boolean; newBadges: Array<{ key: string; name: string }> }> {
  if (params.points <= 0) {
    return { awarded: false, newBadges: [] };
  }

  const inserted = await executor
    .insert(fanEngagementLedger)
    .values({
      userId: params.userId,
      matchId: params.matchId,
      actionType: params.actionType,
      idempotencyKey: params.idempotencyKey,
      points: params.points,
    })
    .onConflictDoNothing()
    .returning({ id: fanEngagementLedger.id });

  if (inserted.length === 0) {
    return { awarded: false, newBadges: [] };
  }

  // Evaluate badge eligibility strictly from persisted records
  const [ledgerAgg, predAgg, boundaryReacts, wicketReacts] = await Promise.all([
    executor
      .select({
        totalPoints: sql<number>`coalesce(sum(${fanEngagementLedger.points}), 0)::int`,
        actionCount: sql<number>`count(*)::int`,
      })
      .from(fanEngagementLedger)
      .where(
        and(
          eq(fanEngagementLedger.userId, params.userId),
          eq(fanEngagementLedger.matchId, params.matchId)
        )
      ),
    executor
      .select({
        predPoints: sql<number>`coalesce(sum(${predictions.points}), 0)::int`,
      })
      .from(predictions)
      .where(
        and(eq(predictions.userId, params.userId), eq(predictions.matchId, params.matchId))
      ),
    executor
      .select({ count: sql<number>`count(*)::int` })
      .from(matchReactions)
      .where(
        and(
          eq(matchReactions.userId, params.userId),
          eq(matchReactions.matchId, params.matchId),
          inArray(matchReactions.reaction, ['amazing', 'cricket'])
        )
      ),
    executor
      .select({ count: sql<number>`count(*)::int` })
      .from(matchReactions)
      .where(
        and(
          eq(matchReactions.userId, params.userId),
          eq(matchReactions.matchId, params.matchId),
          inArray(matchReactions.reaction, ['surprising', 'painful'])
        )
      ),
  ]);

  const totalEngPoints = ledgerAgg[0]?.totalPoints ?? 0;
  const actionCount = ledgerAgg[0]?.actionCount ?? 0;
  const predPoints = predAgg[0]?.predPoints ?? 0;
  const boundaryCount = boundaryReacts[0]?.count ?? 0;
  const wicketCount = wicketReacts[0]?.count ?? 0;

  const eligible: Array<{ key: string; name: string }> = [];
  if (actionCount >= 3) {
    eligible.push({ key: 'matchday_regular', name: 'Matchday Regular' });
  }
  if (predPoints >= 10) {
    eligible.push({ key: 'prediction_pro', name: 'Prediction Pro' });
  }
  if (boundaryCount >= 3) {
    eligible.push({ key: 'boundary_believer', name: 'Boundary Believer' });
  }
  if (wicketCount >= 2) {
    eligible.push({ key: 'wicket_watcher', name: 'Wicket Watcher' });
  }
  if (totalEngPoints >= 25) {
    eligible.push({ key: 'community_champion', name: 'Community Champion' });
  }

  const newBadges: Array<{ key: string; name: string }> = [];
  for (const badge of eligible) {
    const badgeRow = await executor
      .insert(fanBadges)
      .values({
        userId: params.userId,
        matchId: params.matchId,
        badgeKey: badge.key,
        badgeName: badge.name,
      })
      .onConflictDoNothing()
      .returning({ id: fanBadges.id });

    if (badgeRow.length > 0) {
      newBadges.push(badge);
    }
  }

  return { awarded: true, newBadges };
}

export async function recordFanActivity(
  matchId: string,
  userId: string | null,
  activityType: string,
  summary: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  try {
    const [row] = await db
      .insert(fanActivity)
      .values({
        matchId,
        userId,
        activityType,
        summary,
        metadata,
      })
      .returning();

    await pubsub.publish(matchId, {
      type: 'fan_activity',
      matchId,
      activity: {
        id: row.id,
        activityType: row.activityType,
        summary: row.summary,
        createdAt: row.createdAt.toISOString(),
      },
    });
  } catch (err) {
    logger.warn({ err, matchId, activityType }, 'Failed to record fan activity');
  }
}

export function getEngagementConfig() {
  return FAN_ENGAGEMENT_CONFIG;
}
