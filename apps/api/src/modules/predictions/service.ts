import { and, eq } from 'drizzle-orm';
import { getBucketForRuns, scorePrediction, type PredictionBucket } from '@krikbuzz/shared';
import { predictionResults, predictions } from '../../database/schema.js';
import type { db as dbClient } from '../../database/client.js';

type TxOrDb = Parameters<Parameters<typeof dbClient.transaction>[0]>[0];

/**
 * Idempotently scores all predictions for a completed over inside the committing transaction.
 */
export async function scoreCompletedOverPredictions(
  tx: TxOrDb,
  matchId: string,
  innings: number,
  overNumber: number,
  actualRuns: number
): Promise<boolean> {
  const actualBucket = getBucketForRuns(actualRuns);

  // Idempotency guard: only the first caller inserts into prediction_results
  const inserted = await tx
    .insert(predictionResults)
    .values({
      matchId,
      innings,
      overNumber,
      actualRuns,
      actualBucket,
    })
    .onConflictDoNothing()
    .returning({ id: predictionResults.id });

  if (inserted.length === 0) {
    return false;
  }

  const pendingPredictions = await tx
    .select()
    .from(predictions)
    .where(
      and(
        eq(predictions.matchId, matchId),
        eq(predictions.innings, innings),
        eq(predictions.overNumber, overNumber),
        eq(predictions.status, 'pending')
      )
    );

  const now = new Date();
  for (const pred of pendingPredictions) {
    const result = scorePrediction(pred.bucket as PredictionBucket, actualRuns);
    await tx
      .update(predictions)
      .set({
        status: 'scored',
        points: result.points,
        scoredAt: now,
      })
      .where(eq(predictions.id, pred.id));
  }

  return true;
}
