import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WsServerEventSchema } from '@krikbuzz/shared';
import { env } from '../../apps/api/src/config/env.js';
import { db } from '../../apps/api/src/database/client.js';
import { pubsub } from '../../apps/api/src/services/pubsub.js';
import {
  normalizeSportScoreMatch,
  SportScoreProvider,
} from '../../apps/api/src/services/cricket-data/sportscore.js';
import {
  computeSnapshotHash,
  RealMatchSyncService,
} from '../../apps/api/src/services/cricket-data/sync-service.js';
import { parseOversToLegalBalls } from '../../apps/api/src/services/cricket-data/types.js';
import { commitDelivery } from '../../apps/api/src/simulator/demo-simulator.js';

describe('Real-World Cricket Data Integration', () => {
  const origEnabled = env.REAL_CRICKET_DATA_ENABLED;

  beforeEach(() => {
    vi.restoreAllMocks();
    env.REAL_CRICKET_DATA_ENABLED = false;
  });

  afterEach(() => {
    env.REAL_CRICKET_DATA_ENABLED = origEnabled;
  });

  it('normalizes SportScore live, upcoming, and completed fixtures and rejects malformed payloads', () => {
    expect(parseOversToLegalBalls('14.3')).toEqual({ overs: '14.3', legalBalls: 87 });
    expect(parseOversToLegalBalls('invalid')).toEqual({ overs: '0.0', legalBalls: 0 });

    const live = normalizeSportScoreMatch({
      id: 9012,
      status_type: 'inprogress',
      tournament_name: 'IPL 2026',
      home_team: { name: 'Mumbai Indians', short_name: 'MI' },
      away_team: { name: 'Royal Challengers Bengaluru', short_name: 'RCB' },
      home_score: { runs: 164, wickets: 4, overs: '17.2' },
      current_innings: 1,
      has_ball_by_ball: false,
    });
    expect(live).not.toBeNull();
    expect(live?.internalMatchId).toBe('real:sportscore:9012');
    expect(live?.status).toBe('live');
    expect(live?.legalBalls).toBe(104);
    expect(live?.hasBallByBall).toBe(false);
    expect(live?.attributionText).toBe('Powered by SportScore');

    const upcoming = normalizeSportScoreMatch({
      id: '9013',
      status_type: 'notstarted',
      home_team: { name: 'India' },
      away_team: { name: 'Australia' },
    });
    expect(upcoming?.status).toBe('upcoming');

    const completed = normalizeSportScoreMatch({
      id: '9014',
      status_type: 'finished',
      home_team: { name: 'England' },
      away_team: { name: 'New Zealand' },
    });
    expect(completed?.status).toBe('completed');

    expect(normalizeSportScoreMatch({ invalid: true })).toBeNull();
  });

  it('keeps real-data sync disabled by default when REAL_CRICKET_DATA_ENABLED=false', async () => {
    const mockProvider = new SportScoreProvider(async () => {
      throw new Error('Must not fetch when disabled');
    });
    const svc = new RealMatchSyncService({
      sportscore: mockProvider,
      cricketdata: mockProvider,
    });

    const result = await svc.syncOnce();
    expect(result).toEqual({ synced: 0, skippedDuplicates: 0, lockAcquired: false });
    expect(svc.getStatus().enabled).toBe(false);
  });

  it('handles provider 429 rate limits and 5xx outages gracefully without crashing', async () => {
    const provider429 = new SportScoreProvider(
      async () => new Response('Rate limited', { status: 429 })
    );
    await expect(provider429.getLiveMatches()).rejects.toThrow(/429/);
    expect(provider429.getProviderHealth().healthy).toBe(false);
    expect(provider429.getProviderHealth().rateLimitedUntil).not.toBeNull();

    const provider500 = new SportScoreProvider(
      async () => new Response('Upstream error', { status: 503 })
    );
    await expect(provider500.getLiveMatches()).rejects.toThrow(/503/);
    expect(provider500.getProviderHealth().consecutiveFailures).toBe(1);
  });

  it('suppresses duplicate snapshots and publishes additive score_update events only on change', async () => {
    env.REAL_CRICKET_DATA_ENABLED = true;
    const sample = normalizeSportScoreMatch({
      id: '777',
      status_type: 'inprogress',
      home_team: { name: 'Chennai Super Kings' },
      away_team: { name: 'Kolkata Knight Riders' },
      home_score: { runs: 92, wickets: 2, overs: '10.0' },
      current_innings: 1,
    })!;
    const hash = computeSnapshotHash(sample);

    const mockProvider = new SportScoreProvider(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: '777',
                status_type: 'inprogress',
                home_team: { name: 'Chennai Super Kings' },
                away_team: { name: 'Kolkata Knight Riders' },
                home_score: { runs: 92, wickets: 2, overs: '10.0' },
                current_innings: 1,
              },
            ],
          }),
          { status: 200 }
        )
    );

    vi.spyOn(pubsub, 'getCommandClient').mockReturnValue(null);
    const publishSpy = vi.spyOn(pubsub, 'publish').mockResolvedValue();
    vi.spyOn(db.query.matches, 'findFirst').mockResolvedValue({
      id: sample.internalMatchId,
      dataSource: 'REAL_PROVIDER',
      snapshotHash: hash,
    } as never);
    vi.spyOn(db, 'update').mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue(undefined),
      }),
    } as never);

    const svc = new RealMatchSyncService({
      sportscore: mockProvider,
      cricketdata: mockProvider,
    });
    const res = await svc.syncOnce();
    expect(res.synced).toBe(0);
    expect(res.skippedDuplicates).toBe(1);
    expect(publishSpy).not.toHaveBeenCalled();

    // Validate additive score_update WS schema
    const wsEvent = WsServerEventSchema.parse({
      type: 'score_update',
      matchId: sample.internalMatchId,
      dataSource: 'REAL_PROVIDER',
      providerName: 'sportscore',
      status: 'live',
      innings: 1,
      totalRuns: 92,
      wickets: 2,
      overs: '10.0',
      legalBalls: 60,
      currentRunRate: 9.2,
      target: null,
      striker: 'Unavailable',
      nonStriker: 'Unavailable',
      currentBowler: 'Unavailable',
      hasBallByBall: false,
      updatedAt: new Date().toISOString(),
      attributionText: 'Powered by SportScore',
      attributionUrl: 'https://sportscore.com/',
    });
    expect(wsEvent.type).toBe('score_update');
  });

  it('enforces SIMULATOR vs REAL_PROVIDER isolation in commitDelivery', async () => {
    vi.spyOn(db, 'transaction').mockImplementation(async (fn) => {
      const fakeTx = {
        select: () => ({
          from: () => ({
            where: async () => [{ dataSource: 'REAL_PROVIDER' }],
          }),
        }),
      };
      return fn(fakeTx as never);
    });

    await expect(commitDelivery('real:sportscore:999')).rejects.toThrow(
      /Simulator isolation violation/
    );
  });
});
