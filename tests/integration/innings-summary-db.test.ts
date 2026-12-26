import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { applyDelivery, createInitialMatchState } from '@krikbuzz/cricket-engine';
import { db, pool } from '../../apps/api/src/database/client.js';
import { inningsSummaries, matches, matchState } from '../../apps/api/src/database/schema.js';
import { runMigrations } from '../../apps/api/src/database/migrate.js';
import { generateInningsSummary } from '../../apps/api/src/workers/innings-summary.js';
import { buildServer } from '../../apps/api/src/server.js';

describe('G2: Innings Summary PostgreSQL Persistence & Idempotency', () => {
  const testMatchId = `g2-test-${Date.now()}`;
  let app: Awaited<ReturnType<typeof buildServer>>['app'];
  let wsServer: Awaited<ReturnType<typeof buildServer>>['wsServer'];

  beforeAll(async () => {
    await runMigrations();
    const initial = createInitialMatchState(testMatchId, 0, 20);
    await db.insert(matches).values({
      id: testMatchId,
      name: 'G2 Integration Test Match',
      format: 'T20',
      status: 'live',
      currentInnings: 1,
      currentOver: 0,
      currentLegalBall: 0,
    });
    await db.insert(matchState).values({
      matchId: testMatchId,
      innings: 1,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      currentRunRate: 0,
      target: null,
      striker: initial.innings1.striker,
      nonStriker: initial.innings1.nonStriker,
      currentBowler: initial.innings1.currentBowler,
      partnership: initial.innings1.partnership,
      engineState: initial,
    });
    const built = await buildServer();
    app = built.app;
    wsServer = built.wsServer;
  });

  afterAll(async () => {
    await db.delete(inningsSummaries).where(eq(inningsSummaries.matchId, testMatchId)).catch(() => {});
    await db.delete(matches).where(eq(matches.id, testMatchId)).catch(() => {});
    await wsServer?.close();
    await app?.close();
    await pool.end();
  });

  it('persists innings summary idempotently, exposes it on GET /api/matches/:id, and skips incomplete innings', async () => {
    const initial = createInitialMatchState(testMatchId, 0, 20);
    const incomplete = applyDelivery(initial, {
      runsBat: 4,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    expect(incomplete.inningsCompleted).toBe(false);

    // Incomplete innings must not have a persisted summary
    const beforeRows = await db
      .select()
      .from(inningsSummaries)
      .where(eq(inningsSummaries.matchId, testMatchId));
    expect(beforeRows).toHaveLength(0);

    // Complete innings summary persistence (idempotent across duplicate calls)
    const completedInnings = {
      ...incomplete.nextState.innings1,
      totalRuns: 152,
      wickets: 6,
      legalBalls: 120,
    };

    await generateInningsSummary(testMatchId, completedInnings, {
      isConfigured: () => true,
      groqCaller: async () => ({
        ok: true,
        content: 'Mumbai Mavericks finished on 152/6 in 20.0 overs.',
        durationMs: 120,
      }),
    });

    // Duplicate call for the same (matchId, innings) must not create a second row
    await generateInningsSummary(testMatchId, completedInnings, {
      isConfigured: () => false,
    });

    const rows = await db
      .select()
      .from(inningsSummaries)
      .where(and(eq(inningsSummaries.matchId, testMatchId), eq(inningsSummaries.innings, 1)));

    expect(rows).toHaveLength(1);
    expect(rows[0]?.source).toBe('llm');
    expect(rows[0]?.summaryText).toContain('152/6');

    const res = await app.inject({
      method: 'GET',
      url: `/api/matches/${testMatchId}`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { inningsSummaries: Array<{ innings: number; source: string; totalRuns: number }> };
    expect(body.inningsSummaries).toHaveLength(1);
    expect(body.inningsSummaries[0]?.source).toBe('llm');
    expect(body.inningsSummaries[0]?.totalRuns).toBe(152);
  });
});
