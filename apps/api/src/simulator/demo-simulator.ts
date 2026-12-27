import pg from 'pg';
import { and, eq, gt, sql } from 'drizzle-orm';
import { DEMO_MATCH_ID, type WsBallEvent, type WsLeaderboardEvent } from '@krikbuzz/shared';
import {
  applyDelivery,
  generateWeightedDelivery,
  getActiveInnings,
  type DeliveryInput,
  type MatchEngineState,
} from '@krikbuzz/cricket-engine';
import { env } from '../config/env.js';
import { db, pool } from '../database/client.js';
import { balls, eventOutbox, matches, matchState } from '../database/schema.js';
import { scoreCompletedOverPredictions } from '../modules/predictions/service.js';
import { commentaryWorker } from '../workers/commentary.js';
import { generateInningsSummary } from '../workers/innings-summary.js';
import { outboxPublisher } from '../workers/outbox.js';
import { dispatchAlertsForDelivery } from '../modules/alerts/push-service.js';
import { publishMatchPulseUpdate } from '../modules/matches/pulse-service.js';
import { logger } from '../utils/logger.js';

const DEMO_LOCK_KEY = 928374651; // Deterministic 32-bit advisory lock ID for demo simulator

export async function commitDelivery(
  matchId: string,
  overrideInput?: DeliveryInput
): Promise<{ seq: number; event: WsBallEvent; committedAt: string }> {
  const txResult = await db.transaction(async (tx) => {
    // 0. Enforce SIMULATOR vs REAL_PROVIDER isolation
    const matchRows = await tx
      .select({ dataSource: matches.dataSource })
      .from(matches)
      .where(eq(matches.id, matchId));
    if (matchRows[0]?.dataSource === 'REAL_PROVIDER') {
      throw new Error(`Simulator isolation violation: matchId=${matchId} is owned by REAL_PROVIDER`);
    }

    // 1. Lock match_state row for this match
    const lockedRows = await tx.execute(
      sql`SELECT engine_state FROM match_state WHERE match_id = ${matchId} FOR UPDATE`
    );

    if (lockedRows.rows.length === 0) {
      throw new Error(`Match state not found for matchId=${matchId}`);
    }

    const engineState = lockedRows.rows[0].engine_state as MatchEngineState;
    const activeBefore = getActiveInnings(engineState);
    const currentOverNumber = Math.floor(activeBefore.legalBalls / 6);

    const cycleStartSeq = engineState.status === 'completed' ? engineState.lastSeq : (engineState.cycleStartSeq ?? 0);

    // Compute runs already scored in the current over for accurate over-total calculation
    const overRunsRows = await tx
      .select({ sum: sql<number>`coalesce(sum(${balls.totalRuns}), 0)::int` })
      .from(balls)
      .where(
        and(
          eq(balls.matchId, matchId),
          eq(balls.innings, activeBefore.innings),
          eq(balls.overNumber, currentOverNumber),
          gt(balls.seq, cycleStartSeq)
        )
      );
    const currentOverRunsSoFar = overRunsRows[0]?.sum ?? 0;

    // 2. Compute next delivery deterministically
    const deliveryInput = overrideInput ?? generateWeightedDelivery(engineState);
    const applied = applyDelivery(engineState, deliveryInput, currentOverRunsSoFar);
    const nextActive = getActiveInnings(applied.nextState);
    const committedAt = new Date();

    // 3. Insert delivery into balls
    await tx.insert(balls).values({
      matchId,
      seq: applied.seq,
      innings: applied.innings,
      overNumber: applied.overNumber,
      ballInOver: applied.ballInOver,
      batter: applied.batter,
      bowler: applied.bowler,
      runsBat: applied.runsBat,
      extras: applied.extras,
      totalRuns: applied.totalRuns,
      extraType: applied.extraType,
      isLegal: applied.isLegal,
      isWicket: applied.isWicket,
      wicketType: applied.wicketType,
      dismissedPlayer: applied.dismissedPlayer,
      commentaryStatus: 'pending',
      createdAt: committedAt,
    });

    // 4. Update authoritative match_state and matches
    await tx
      .update(matchState)
      .set({
        innings: nextActive.innings,
        totalRuns: nextActive.totalRuns,
        wickets: nextActive.wickets,
        legalBalls: nextActive.legalBalls,
        currentRunRate: applied.runRate,
        target: nextActive.target,
        striker: nextActive.striker,
        nonStriker: nextActive.nonStriker,
        currentBowler: nextActive.currentBowler,
        partnership: nextActive.partnership,
        engineState: applied.nextState,
        updatedAt: committedAt,
      })
      .where(eq(matchState.matchId, matchId));

    await tx
      .update(matches)
      .set({
        status: applied.nextState.status,
        currentInnings: nextActive.innings,
        currentOver: Math.floor(nextActive.legalBalls / 6),
        currentLegalBall: nextActive.legalBalls % 6,
        updatedAt: committedAt,
      })
      .where(eq(matches.id, matchId));

    // 5. Score completed over predictions idempotently inside the transaction
    let leaderboardScored = false;
    if (
      applied.overCompleted &&
      applied.completedOverNumber !== null &&
      applied.completedOverRuns !== null
    ) {
      leaderboardScored = await scoreCompletedOverPredictions(
        tx,
        matchId,
        applied.innings,
        applied.completedOverNumber,
        applied.completedOverRuns
      );
    }

    // 6. Insert transactional outbox event(s)
    const ballEvent: WsBallEvent = {
      type: 'ball',
      seq: applied.seq,
      matchId,
      ball: {
        innings: applied.innings,
        over: applied.overNumber,
        ballInOver: applied.ballInOver,
        batter: applied.batter,
        bowler: applied.bowler,
        runsBat: applied.runsBat,
        extras: applied.extras,
        totalRuns: applied.totalRuns,
        extraType: applied.extraType,
        isLegal: applied.isLegal,
        wicket: applied.isWicket,
        wicketType: applied.wicketType,
        dismissedPlayer: applied.dismissedPlayer,
        commentary: null,
        commentarySource: 'pending',
        committedAt: committedAt.toISOString(),
        totalScore: nextActive.totalRuns,
        totalWickets: nextActive.wickets,
        legalBalls: nextActive.legalBalls,
        runRate: applied.runRate,
        target: nextActive.target,
        striker: nextActive.striker,
        nonStriker: nextActive.nonStriker,
      },
    };

    const outboxIds: string[] = [];
    const [ballOutbox] = await tx
      .insert(eventOutbox)
      .values({
        eventType: 'ball',
        matchId,
        aggregateSeq: applied.seq,
        payload: ballEvent,
      })
      .returning({ id: eventOutbox.id });
    outboxIds.push(ballOutbox.id);

    if (leaderboardScored && applied.completedOverNumber !== null) {
      const lbEvent: WsLeaderboardEvent = {
        type: 'leaderboard',
        matchId,
        innings: applied.innings,
        overNumber: applied.completedOverNumber,
      };
      const [lbOutbox] = await tx
        .insert(eventOutbox)
        .values({
          eventType: 'leaderboard',
          matchId,
          aggregateSeq: applied.seq,
          payload: lbEvent,
        })
        .returning({ id: eventOutbox.id });
      outboxIds.push(lbOutbox.id);
    }

    return {
      prevEngineState: engineState,
      applied,
      ballEvent,
      outboxIds,
      committedAt: committedAt.toISOString(),
    };
  });

  // 7. Post-commit side effects (never block the transaction)
  await outboxPublisher.publishEventsById(txResult.outboxIds);
  void publishMatchPulseUpdate(matchId, txResult.applied.nextState);
  void dispatchAlertsForDelivery(txResult.prevEngineState, txResult.applied);

  const activeInnings =
    txResult.applied.nextState.currentInnings === 1
      ? txResult.applied.nextState.innings1
      : txResult.applied.nextState.innings2;
  const batterStats = activeInnings?.batters[txResult.applied.batter];
  const prevBatterRuns = (batterStats?.runs ?? 0) - txResult.applied.runsBat;
  const currBatterRuns = batterStats?.runs ?? 0;
  const isMilestone =
    txResult.applied.runsBat > 0 &&
    ((prevBatterRuns < 50 && currBatterRuns >= 50) ||
      (prevBatterRuns < 100 && currBatterRuns >= 100));

  commentaryWorker.enqueue({
    matchId,
    seq: txResult.applied.seq,
    innings: txResult.applied.innings,
    overNumber: txResult.applied.overNumber,
    ballInOver: txResult.applied.ballInOver,
    batter: txResult.applied.batter,
    bowler: txResult.applied.bowler,
    runsBat: txResult.applied.runsBat,
    extras: txResult.applied.extras,
    totalRuns: txResult.applied.totalRuns,
    extraType: txResult.applied.extraType,
    isLegal: txResult.applied.isLegal,
    isWicket: txResult.applied.isWicket,
    wicketType: txResult.applied.wicketType,
    dismissedPlayer: txResult.applied.dismissedPlayer,
    totalRunsSnapshot: activeInnings?.totalRuns,
    wicketsSnapshot: activeInnings?.wickets,
    batterRuns: currBatterRuns,
    isMilestone,
  });

  if (txResult.applied.inningsCompleted && txResult.applied.completedInningsNumber) {
    const completedInnings =
      txResult.applied.completedInningsNumber === 1
        ? txResult.applied.nextState.innings1
        : txResult.applied.nextState.innings2;
    if (completedInnings) {
      void generateInningsSummary(matchId, completedInnings);
    }
  }

  return {
    seq: txResult.applied.seq,
    event: txResult.ballEvent,
    committedAt: txResult.committedAt,
  };
}

class DemoSimulator {
  private lockClient: pg.PoolClient | null = null;
  private hasLock = false;
  private timer: NodeJS.Timeout | null = null;
  private standbyTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private ticking = false;
  private lastTickAt: string | null = null;
  private lastError: string | null = null;

  async start(): Promise<void> {
    if (!env.SIMULATOR_ENABLED) {
      logger.info('Demo simulator disabled via SIMULATOR_ENABLED=false');
      return;
    }

    this.stopping = false;
    await this.tryAcquireAndRun();
  }

  private scheduleStandbyRetry(): void {
    if (this.stopping || this.hasLock || this.standbyTimer) return;
    this.standbyTimer = setInterval(() => {
      if (this.stopping || this.hasLock) {
        this.clearStandbyTimer();
        return;
      }
      void this.tryAcquireAndRun();
    }, 10_000);
  }

  private clearStandbyTimer(): void {
    if (this.standbyTimer) {
      clearInterval(this.standbyTimer);
      this.standbyTimer = null;
    }
  }

  private handleLockLost(err?: unknown): void {
    if (err) {
      logger.warn({ err }, 'Simulator advisory lock client error; entering standby');
    }
    this.hasLock = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.lockClient) {
      try {
        this.lockClient.release(true);
      } catch {
        // ignore release error on broken client
      }
      this.lockClient = null;
    }
    this.scheduleStandbyRetry();
  }

  private async tryAcquireAndRun(): Promise<void> {
    if (this.stopping || this.hasLock) return;
    try {
      this.lockClient = await pool.connect();
      this.lockClient.on('error', (err) => {
        this.handleLockLost(err);
      });
      this.lockClient.on('end', () => {
        if (!this.stopping && this.hasLock) {
          this.handleLockLost(new Error('Advisory lock connection ended'));
        }
      });

      const res = await this.lockClient.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS acquired',
        [DEMO_LOCK_KEY]
      );

      this.hasLock = Boolean(res.rows[0]?.acquired);
      if (!this.hasLock) {
        logger.info('Another API instance holds the demo simulator advisory lock; standing by');
        this.lockClient.release();
        this.lockClient = null;
        this.scheduleStandbyRetry();
        return;
      }

      this.clearStandbyTimer();
      logger.info(
        { intervalMs: env.SIMULATOR_INTERVAL_MS },
        'Acquired demo simulator advisory lock; starting continuous simulation'
      );

      if (this.timer) {
        clearInterval(this.timer);
      }
      this.timer = setInterval(() => {
        void this.tick();
      }, env.SIMULATOR_INTERVAL_MS);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Failed to start simulator';
      logger.error({ err }, 'Failed to acquire simulator advisory lock');
      if (this.lockClient) {
        try {
          this.lockClient.release(true);
        } catch {
          // ignore
        }
        this.lockClient = null;
      }
      this.scheduleStandbyRetry();
    }
  }

  private async tick(): Promise<void> {
    if (this.ticking || !this.hasLock) return;
    this.ticking = true;
    try {
      await commitDelivery(DEMO_MATCH_ID);
      this.lastTickAt = new Date().toISOString();
      this.lastError = null;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Simulator tick failed';
      logger.error({ err }, 'Demo simulator tick failed');
    } finally {
      this.ticking = false;
    }
  }

  getStatus() {
    return {
      enabled: env.SIMULATOR_ENABLED,
      running: this.hasLock && this.timer !== null,
      hasAdvisoryLock: this.hasLock,
      intervalMs: env.SIMULATOR_INTERVAL_MS,
      lastTickAt: this.lastTickAt,
      lastError: this.lastError,
    };
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.clearStandbyTimer();
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.lockClient) {
      if (this.hasLock) {
        await this.lockClient
          .query('SELECT pg_advisory_unlock($1)', [DEMO_LOCK_KEY])
          .catch(() => {});
      }
      this.lockClient.release();
      this.lockClient = null;
      this.hasLock = false;
    }
  }
}

export const demoSimulator = new DemoSimulator();
