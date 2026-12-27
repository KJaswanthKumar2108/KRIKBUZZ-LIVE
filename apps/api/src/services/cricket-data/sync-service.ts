import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { WsScoreUpdateEvent } from '@krikbuzz/shared';
import type { MatchEngineState } from '@krikbuzz/cricket-engine';
import { env } from '../../config/env.js';
import { db } from '../../database/client.js';
import { matches, matchState } from '../../database/schema.js';
import { logger } from '../../utils/logger.js';
import { pubsub } from '../pubsub.js';
import { CricketDataOrgProvider } from './cricketdata.js';
import { SportScoreProvider } from './sportscore.js';
import type { CricketDataProvider, NormalizedCricketMatch } from './types.js';

export function computeSnapshotHash(match: NormalizedCricketMatch): string {
  const payload = JSON.stringify({
    status: match.status,
    innings: match.innings,
    totalRuns: match.totalRuns,
    wickets: match.wickets,
    legalBalls: match.legalBalls,
    target: match.target,
    striker: match.striker,
    nonStriker: match.nonStriker,
    currentBowler: match.currentBowler,
  });
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

function buildMinimalEngineState(match: NormalizedCricketMatch): MatchEngineState {
  const emptyInnings = {
    innings: 1 as const,
    battingTeam: match.homeTeam,
    bowlingTeam: match.awayTeam,
    totalRuns: match.innings === 1 ? match.totalRuns : 0,
    wickets: match.innings === 1 ? match.wickets : 0,
    legalBalls: match.innings === 1 ? match.legalBalls : 0,
    target: null,
    striker: match.innings === 1 ? match.striker : 'Unavailable',
    nonStriker: match.innings === 1 ? match.nonStriker : 'Unavailable',
    currentBowler: match.innings === 1 ? match.currentBowler : 'Unavailable',
    nextBatterIndex: 0,
    bowlerIndex: 0,
    battingLineup: [],
    bowlingLineup: [],
    batters: {},
    bowlers: {},
    partnership: {
      runs: 0,
      balls: 0,
      batter1: match.striker,
      batter2: match.nonStriker,
    },
    isCompleted: match.innings >= 2 || match.status === 'completed',
  };

  const innings2 =
    match.innings >= 2
      ? {
          innings: 2 as const,
          battingTeam: match.awayTeam,
          bowlingTeam: match.homeTeam,
          totalRuns: match.totalRuns,
          wickets: match.wickets,
          legalBalls: match.legalBalls,
          target: match.target,
          striker: match.striker,
          nonStriker: match.nonStriker,
          currentBowler: match.currentBowler,
          nextBatterIndex: 0,
          bowlerIndex: 0,
          battingLineup: [],
          bowlingLineup: [],
          batters: {},
          bowlers: {},
          partnership: {
            runs: 0,
            balls: 0,
            batter1: match.striker,
            batter2: match.nonStriker,
          },
          isCompleted: match.status === 'completed',
        }
      : null;

  return {
    matchId: match.internalMatchId,
    matchName: match.name,
    maxOvers: match.format === 'ODI' ? 50 : 20,
    lastSeq: 0,
    cycleStartSeq: 0,
    status: match.status === 'completed' ? 'completed' : 'live',
    currentInnings: match.innings >= 2 ? 2 : 1,
    innings1: emptyInnings,
    innings2,
    winnerText: null,
  };
}

export class RealMatchSyncService {
  private timer: NodeJS.Timeout | null = null;
  private syncing = false;
  private lastSyncAt: string | null = null;
  private lastError: string | null = null;
  private cachedLiveMatches: { at: number; items: NormalizedCricketMatch[] } | null = null;

  constructor(
    private readonly providers: Record<'sportscore' | 'cricketdata', CricketDataProvider> = {
      sportscore: new SportScoreProvider(),
      cricketdata: new CricketDataOrgProvider(),
    }
  ) {}

  getActiveProvider(): CricketDataProvider {
    return this.providers[env.REAL_CRICKET_PROVIDER] ?? this.providers.sportscore;
  }

  start(): void {
    if (!env.REAL_CRICKET_DATA_ENABLED) {
      logger.info('Real cricket data sync disabled (REAL_CRICKET_DATA_ENABLED=false)');
      return;
    }
    if (this.timer) return;
    logger.info(
      { provider: this.getActiveProvider().name, intervalMs: env.REAL_CRICKET_SYNC_INTERVAL_MS },
      'Starting real cricket data sync service'
    );
    this.timer = setInterval(() => {
      void this.syncOnce();
    }, env.REAL_CRICKET_SYNC_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async acquireDistributedSyncLock(providerName: string): Promise<{ acquired: boolean; release: () => Promise<void> }> {
    const redis = pubsub.getCommandClient();
    if (!redis) {
      return { acquired: true, release: async () => {} };
    }
    const key = `real_cricket:sync:lock:${providerName}`;
    const token = randomUUID();
    const ttlMs = Math.max(5000, env.REAL_CRICKET_SYNC_INTERVAL_MS - 1000);
    try {
      const res = await redis.set(key, token, 'PX', ttlMs, 'NX');
      if (res !== 'OK') {
        return { acquired: false, release: async () => {} };
      }
      return {
        acquired: true,
        release: async () => {
          try {
            const current = await redis.get(key);
            if (current === token) {
              await redis.del(key);
            }
          } catch {
            // ignore
          }
        },
      };
    } catch {
      return { acquired: true, release: async () => {} };
    }
  }

  async syncOnce(): Promise<{ synced: number; skippedDuplicates: number; lockAcquired: boolean }> {
    if (!env.REAL_CRICKET_DATA_ENABLED) {
      return { synced: 0, skippedDuplicates: 0, lockAcquired: false };
    }
    if (this.syncing) {
      return { synced: 0, skippedDuplicates: 0, lockAcquired: false };
    }

    const provider = this.getActiveProvider();
    if (!provider.isConfigured()) {
      return { synced: 0, skippedDuplicates: 0, lockAcquired: false };
    }

    this.syncing = true;
    const lock = await this.acquireDistributedSyncLock(provider.name);
    if (!lock.acquired) {
      this.syncing = false;
      return { synced: 0, skippedDuplicates: 0, lockAcquired: false };
    }

    try {
      const cacheWindowMs = Math.min(10_000, Math.floor(env.REAL_CRICKET_SYNC_INTERVAL_MS / 2));
      let liveMatches: NormalizedCricketMatch[];
      if (this.cachedLiveMatches && Date.now() - this.cachedLiveMatches.at < cacheWindowMs) {
        liveMatches = this.cachedLiveMatches.items;
      } else {
        liveMatches = await provider.getLiveMatches();
        this.cachedLiveMatches = { at: Date.now(), items: liveMatches };
      }

      let synced = 0;
      let skippedDuplicates = 0;

      for (const item of liveMatches) {
        const hash = computeSnapshotHash(item);
        const existing = await db.query.matches.findFirst({
          where: eq(matches.id, item.internalMatchId),
          columns: { id: true, dataSource: true, snapshotHash: true },
        });

        // Never overwrite a SIMULATOR match
        if (existing && existing.dataSource === 'SIMULATOR') {
          continue;
        }

        if (existing && existing.snapshotHash === hash) {
          skippedDuplicates += 1;
          await db
            .update(matches)
            .set({ lastSyncedAt: new Date() })
            .where(eq(matches.id, item.internalMatchId));
          continue;
        }

        const now = new Date();
        const engineState = buildMinimalEngineState(item);

        await db.transaction(async (tx) => {
          await tx
            .insert(matches)
            .values({
              id: item.internalMatchId,
              name: item.name,
              format: item.format,
              status: item.status,
              currentInnings: item.innings,
              currentOver: Math.floor(item.legalBalls / 6),
              currentLegalBall: item.legalBalls % 6,
              dataSource: 'REAL_PROVIDER',
              providerName: item.providerName,
              providerMatchId: item.providerMatchId,
              providerAttribution: item.attributionText,
              providerAttributionUrl: item.attributionUrl,
              hasBallByBall: item.hasBallByBall,
              lastSyncedAt: now,
              snapshotHash: hash,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: matches.id,
              set: {
                name: item.name,
                status: item.status,
                currentInnings: item.innings,
                currentOver: Math.floor(item.legalBalls / 6),
                currentLegalBall: item.legalBalls % 6,
                providerAttribution: item.attributionText,
                providerAttributionUrl: item.attributionUrl,
                hasBallByBall: item.hasBallByBall,
                lastSyncedAt: now,
                snapshotHash: hash,
                updatedAt: now,
              },
            });

          await tx
            .insert(matchState)
            .values({
              matchId: item.internalMatchId,
              innings: item.innings,
              totalRuns: item.totalRuns,
              wickets: item.wickets,
              legalBalls: item.legalBalls,
              currentRunRate: item.currentRunRate,
              target: item.target,
              striker: item.striker,
              nonStriker: item.nonStriker,
              currentBowler: item.currentBowler,
              partnership: engineState.innings1.partnership,
              engineState,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: matchState.matchId,
              set: {
                innings: item.innings,
                totalRuns: item.totalRuns,
                wickets: item.wickets,
                legalBalls: item.legalBalls,
                currentRunRate: item.currentRunRate,
                target: item.target,
                striker: item.striker,
                nonStriker: item.nonStriker,
                currentBowler: item.currentBowler,
                engineState,
                updatedAt: now,
              },
            });
        });

        const scoreEvent: WsScoreUpdateEvent = {
          type: 'score_update',
          matchId: item.internalMatchId,
          dataSource: 'REAL_PROVIDER',
          providerName: item.providerName,
          status: item.status,
          innings: item.innings,
          totalRuns: item.totalRuns,
          wickets: item.wickets,
          overs: item.overs,
          legalBalls: item.legalBalls,
          currentRunRate: item.currentRunRate,
          target: item.target,
          striker: item.striker,
          nonStriker: item.nonStriker,
          currentBowler: item.currentBowler,
          hasBallByBall: item.hasBallByBall,
          updatedAt: now.toISOString(),
          attributionText: item.attributionText,
          attributionUrl: item.attributionUrl,
        };
        await pubsub.publish(item.internalMatchId, scoreEvent);
        synced += 1;
      }

      this.lastSyncAt = new Date().toISOString();
      this.lastError = null;
      return { synced, skippedDuplicates, lockAcquired: true };
    } catch (err) {
      this.lastError = err instanceof Error ? err.message.slice(0, 140) : 'Real match sync failed';
      logger.warn({ error: this.lastError }, 'Real cricket data sync failed');
      return { synced: 0, skippedDuplicates: 0, lockAcquired: true };
    } finally {
      await lock.release();
      this.syncing = false;
    }
  }

  getStatus() {
    const provider = this.getActiveProvider();
    return {
      enabled: env.REAL_CRICKET_DATA_ENABLED,
      provider: provider.name,
      syncIntervalMs: env.REAL_CRICKET_SYNC_INTERVAL_MS,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      health: provider.getProviderHealth(),
    };
  }

  resetForTests(): void {
    this.stop();
    this.syncing = false;
    this.lastSyncAt = null;
    this.lastError = null;
    this.cachedLiveMatches = null;
  }
}

export const realMatchSyncService = new RealMatchSyncService();
