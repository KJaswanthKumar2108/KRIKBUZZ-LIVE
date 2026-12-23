import { and, asc, eq, gt } from 'drizzle-orm';
import type { MatchPulseSnapshot, WsMatchPulseEvent } from '@krikbuzz/shared';
import {
  computeMatchPulseSnapshot,
  type MatchEngineState,
  type PulseBallRecord,
} from '@krikbuzz/cricket-engine';
import { db } from '../../database/client.js';
import { balls, matchState } from '../../database/schema.js';
import { pubsub } from '../../services/pubsub.js';
import { logger } from '../../utils/logger.js';

export async function fetchCycleBalls(
  matchId: string,
  cycleStartSeq: number
): Promise<PulseBallRecord[]> {
  return db
    .select({
      seq: balls.seq,
      innings: balls.innings,
      overNumber: balls.overNumber,
      ballInOver: balls.ballInOver,
      batter: balls.batter,
      bowler: balls.bowler,
      runsBat: balls.runsBat,
      extras: balls.extras,
      totalRuns: balls.totalRuns,
      isLegal: balls.isLegal,
      isWicket: balls.isWicket,
    })
    .from(balls)
    .where(and(eq(balls.matchId, matchId), gt(balls.seq, cycleStartSeq)))
    .orderBy(asc(balls.seq));
}

export async function getMatchPulseForMatch(matchId: string): Promise<MatchPulseSnapshot | null> {
  const stateRow = await db.query.matchState.findFirst({
    where: eq(matchState.matchId, matchId),
    columns: { engineState: true },
  });
  if (!stateRow) return null;

  const engine = stateRow.engineState as MatchEngineState;
  const cycleBalls = await fetchCycleBalls(matchId, engine.cycleStartSeq ?? 0);
  return computeMatchPulseSnapshot(engine, cycleBalls);
}

export async function publishMatchPulseUpdate(
  matchId: string,
  engine: MatchEngineState
): Promise<void> {
  try {
    const cycleBalls = await fetchCycleBalls(matchId, engine.cycleStartSeq ?? 0);
    const pulse = computeMatchPulseSnapshot(engine, cycleBalls);
    const event: WsMatchPulseEvent = {
      type: 'matchpulse',
      matchId,
      seq: engine.lastSeq,
      pulse,
    };
    await pubsub.publish(matchId, event);
  } catch (err) {
    logger.warn({ err, matchId, seq: engine.lastSeq }, 'Failed to publish MatchPulse update');
  }
}
