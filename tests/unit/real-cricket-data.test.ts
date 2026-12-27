import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WsServerEventSchema } from '@krikbuzz/shared';
import { env } from '../../apps/api/src/config/env.js';
import { db } from '../../apps/api/src/database/client.js';
import { pubsub } from '../../apps/api/src/services/pubsub.js';
import { CricketDataOrgProvider } from '../../apps/api/src/services/cricket-data/cricketdata.js';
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

// Recorded sanitized fixtures matching live SportScore v1 responses (2026-12-27)
const RECORDED_LIVE_FIXTURE = {
  sport: 'cricket',
  date: '2026-12-27',
  count: 2,
  matches: [
    {
      home: 'India',
      away: 'Sri Lanka',
      home_score: '223/5',
      away_score: '0/0',
      status: 'live',
      status_text: '1st innings (home)',
      coverage_mlive: true,
      time: '2026-12-27T13:30:00+00:00',
      competition: 'T20 Series India vs. Sri Lanka',
      url: '/cricket/match/india-vs-sri-lanka/',
      home_slug: 'india',
      away_slug: 'sri-lanka',
      home_innings: [{ runs: 223, wickets: 5, overs: '17.2', super_over: false }],
      away_innings: [{ runs: 0, wickets: 0, overs: '0', super_over: false }],
    },
    {
      home: 'Australia',
      away: 'New Zealand',
      status: 'live',
      status_text: 'End of day',
      time: '2026-12-25T23:30:00+00:00',
      competition: 'Test Series Australia vs New Zealand',
      url: '/cricket/match/australia-vs-new-zealand/',
      home_slug: 'australia',
      away_slug: 'new-zealand',
      home_innings: [{ runs: 228, wickets: 10, overs: '75.4', super_over: false }],
      away_innings: [{ runs: 109, wickets: 3, overs: '45', super_over: false }],
    },
  ],
};

const RECORDED_FIXTURES_RESPONSE = {
  sport: 'cricket',
  date: '2026-12-27',
  count: 2,
  matches: [
    {
      home: 'Central Stags',
      away: 'Wellington Firebirds',
      status: 'finished',
      status_text: 'Finished',
      time: '2026-12-27T02:45:00+00:00',
      competition: 'Super Smash',
      url: '/cricket/match/wellington-firebirds-vs-central-stags/',
      home_slug: 'central-stags',
      away_slug: 'wellington-firebirds',
      home_innings: [{ runs: 194, wickets: 6, overs: '20', super_over: false }],
      away_innings: [{ runs: 67, wickets: 10, overs: '12.4', super_over: false }],
      result_text: 'Central Stags won by 127 runs',
      winner: 'home',
    },
    {
      home: 'England',
      away: 'Pakistan',
      status: 'notstarted',
      status_text: 'Not started',
      time: '2026-12-27T18:00:00+00:00',
      competition: 'T20 International',
      url: '/cricket/match/england-vs-pakistan/',
      home_slug: 'england',
      away_slug: 'pakistan',
      home_innings: [],
      away_innings: [],
    },
  ],
};

describe('Real-World Cricket Data Integration', () => {
  const origEnabled = env.REAL_CRICKET_DATA_ENABLED;

  beforeEach(() => {
    vi.restoreAllMocks();
    env.REAL_CRICKET_DATA_ENABLED = false;
  });

  afterEach(() => {
    env.REAL_CRICKET_DATA_ENABLED = origEnabled;
  });

  it('normalizes recorded SportScore v1 live, finished, and upcoming fixtures and rejects malformed payloads', async () => {
    expect(parseOversToLegalBalls('17.2')).toEqual({ overs: '17.2', legalBalls: 104 });
    expect(parseOversToLegalBalls('45')).toEqual({ overs: '45.0', legalBalls: 270 });
    expect(parseOversToLegalBalls('invalid')).toEqual({ overs: '0.0', legalBalls: 0 });

    const provider = new SportScoreProvider(async (url) => {
      if (url.includes('/cricket/live/')) {
        return new Response(JSON.stringify(RECORDED_LIVE_FIXTURE), { status: 200 });
      }
      if (url.includes('/fixtures/')) {
        return new Response(JSON.stringify(RECORDED_FIXTURES_RESPONSE), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          sport: 'cricket',
          match: {
            ...RECORDED_LIVE_FIXTURE.matches[0],
            id: 'y0or5wc58928rwz',
            scorecard: { innings: [] },
          },
        }),
        { status: 200 }
      );
    });

    const liveList = await provider.getLiveMatches();
    expect(liveList).toHaveLength(2);
    expect(liveList[0]?.providerMatchId).toBe('india-vs-sri-lanka');
    expect(liveList[0]?.internalMatchId).toBe('real:sportscore:india-vs-sri-lanka');
    expect(liveList[0]?.status).toBe('live');
    expect(liveList[0]?.format).toBe('T20');
    expect(liveList[0]?.totalRuns).toBe(223);
    expect(liveList[0]?.wickets).toBe(5);
    expect(liveList[0]?.legalBalls).toBe(104);
    expect(liveList[0]?.hasBallByBall).toBe(false);
    expect(liveList[0]?.attributionText).toBe('Powered by SportScore');

    expect(liveList[1]?.format).toBe('TEST');
    expect(liveList[1]?.totalRuns).toBe(109);
    expect(liveList[1]?.legalBalls).toBe(270);

    const fixturesList = await provider.getFixtures('2026-12-27');
    expect(fixturesList).toHaveLength(2);
    expect(fixturesList[0]?.status).toBe('completed');
    expect(fixturesList[1]?.status).toBe('upcoming');

    const detail = await provider.getMatchDetails('india-vs-sri-lanka');
    expect(detail?.internalMatchId).toBe(liveList[0]?.internalMatchId);

    const bbb = await provider.getBallByBall('india-vs-sri-lanka');
    expect(bbb).toEqual({ supported: false, deliveries: [] });

    expect(normalizeSportScoreMatch({ invalid: true })).toBeNull();
  });

  it('handles empty live matches list cleanly', async () => {
    const provider = new SportScoreProvider(
      async () =>
        new Response(JSON.stringify({ sport: 'cricket', date: '2026-12-27', count: 0, matches: [] }), {
          status: 200,
        })
    );
    const matches = await provider.getLiveMatches();
    expect(matches).toEqual([]);
    expect(provider.getProviderHealth().healthy).toBe(true);
  });

  it('keeps real-data sync disabled by default and marks CricketDataOrgProvider unavailable', async () => {
    const secondary = new CricketDataOrgProvider();
    expect(secondary.isConfigured()).toBe(false);
    expect(secondary.getProviderHealth().healthy).toBe(false);
    await expect(secondary.getLiveMatches()).rejects.toThrow(/unavailable/i);

    const mockProvider = new SportScoreProvider(async () => {
      throw new Error('Must not fetch when disabled');
    });
    const svc = new RealMatchSyncService({
      sportscore: mockProvider,
      cricketdata: secondary,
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
    const sample = normalizeSportScoreMatch(RECORDED_LIVE_FIXTURE.matches[0])!;
    const hash = computeSnapshotHash(sample);

    const mockProvider = new SportScoreProvider(
      async () => new Response(JSON.stringify({ sport: 'cricket', count: 1, matches: [RECORDED_LIVE_FIXTURE.matches[0]] }), { status: 200 })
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
      cricketdata: new CricketDataOrgProvider(),
    });
    const res = await svc.syncOnce();
    expect(res.synced).toBe(0);
    expect(res.skippedDuplicates).toBe(1);
    expect(publishSpy).not.toHaveBeenCalled();

    const wsEvent = WsServerEventSchema.parse({
      type: 'score_update',
      matchId: sample.internalMatchId,
      dataSource: 'REAL_PROVIDER',
      providerName: 'sportscore',
      status: 'live',
      innings: 1,
      totalRuns: 223,
      wickets: 5,
      overs: '17.2',
      legalBalls: 104,
      currentRunRate: 12.87,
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

    await expect(commitDelivery('real:sportscore:india-vs-sri-lanka')).rejects.toThrow(
      /Simulator isolation violation/
    );
  });
});
