import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import { ExtraTypeSchema, WicketTypeSchema } from '@krikbuzz/shared';
import {
  computeMatchPulseSnapshot,
  formatOvers,
  type MatchEngineState,
} from '@krikbuzz/cricket-engine';
import { env } from '../../config/env.js';
import { db } from '../../database/client.js';
import { balls, commentary, inningsSummaries, matches, matchState } from '../../database/schema.js';
import { requireAdmin } from '../../middleware/auth.js';
import { realMatchSyncService } from '../../services/cricket-data/sync-service.js';
import { commitDelivery } from '../../simulator/demo-simulator.js';
import { fetchCycleBalls, getMatchPulseForMatch } from './pulse-service.js';

const SimulateBodySchema = z
  .object({
    runsBat: z.number().int().min(0).max(6).default(0),
    extras: z.number().int().min(0).max(7).default(0),
    extraType: ExtraTypeSchema.default('none'),
    wicket: z.boolean().default(false),
    wicketType: WicketTypeSchema.default('none'),
  })
  .optional();

export async function matchRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/matches', async () => {
    const rows = await db
      .select({
        id: matches.id,
        name: matches.name,
        format: matches.format,
        status: matches.status,
        currentInnings: matches.currentInnings,
        currentOver: matches.currentOver,
        currentLegalBall: matches.currentLegalBall,
        dataSource: matches.dataSource,
        providerName: matches.providerName,
        providerAttribution: matches.providerAttribution,
        providerAttributionUrl: matches.providerAttributionUrl,
        hasBallByBall: matches.hasBallByBall,
        lastSyncedAt: matches.lastSyncedAt,
        updatedAt: matches.updatedAt,
        totalRuns: matchState.totalRuns,
        wickets: matchState.wickets,
        legalBalls: matchState.legalBalls,
        currentRunRate: matchState.currentRunRate,
        target: matchState.target,
      })
      .from(matches)
      .leftJoin(matchState, eq(matchState.matchId, matches.id));

    const visibleRows = env.REAL_CRICKET_DATA_ENABLED
      ? rows
      : rows.filter((r) => r.dataSource !== 'REAL_PROVIDER');

    return {
      matches: visibleRows.map((r) => ({
        ...r,
        overs: formatOvers(r.legalBalls ?? 0),
        isDemo: r.id === 'demo',
      })),
    };
  });

  app.get('/api/matches/real/discover', async () => {
    if (!env.REAL_CRICKET_DATA_ENABLED) {
      return {
        enabled: false,
        provider: env.REAL_CRICKET_PROVIDER,
        matches: [],
        fixtures: [],
        health: realMatchSyncService.getStatus(),
      };
    }

    const provider = realMatchSyncService.getActiveProvider();
    let liveMatches: Awaited<ReturnType<typeof provider.getLiveMatches>> = [];
    let fixtures: Awaited<ReturnType<typeof provider.getFixtures>> = [];
    try {
      [liveMatches, fixtures] = await Promise.all([
        provider.getLiveMatches(),
        provider.getFixtures(),
      ]);
    } catch {
      // Graceful degradation on provider outage
    }

    return {
      enabled: true,
      provider: provider.name,
      attributionText: provider.attributionText,
      attributionUrl: provider.attributionUrl,
      matches: liveMatches,
      fixtures,
      health: realMatchSyncService.getStatus(),
    };
  });

  app.get<{ Params: { id: string } }>('/api/matches/:id', async (request, reply) => {
    const { id } = request.params;
    const stateRow = await db.query.matchState.findFirst({
      where: eq(matchState.matchId, id),
    });
    const matchRow = await db.query.matches.findFirst({
      where: eq(matches.id, id),
    });

    if (!stateRow || !matchRow) {
      return reply.code(404).send({
        error: 'NotFound',
        message: `Match '${id}' not found.`,
      });
    }

    const engine = stateRow.engineState as MatchEngineState;
    const recentBalls = await db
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
        extraType: balls.extraType,
        isLegal: balls.isLegal,
        isWicket: balls.isWicket,
        wicketType: balls.wicketType,
        dismissedPlayer: balls.dismissedPlayer,
        commentaryStatus: balls.commentaryStatus,
        createdAt: balls.createdAt,
        commentaryText: commentary.text,
        commentarySource: commentary.source,
      })
      .from(balls)
      .leftJoin(
        commentary,
        and(eq(commentary.matchId, balls.matchId), eq(commentary.ballSeq, balls.seq))
      )
      .where(eq(balls.matchId, id))
      .orderBy(desc(balls.seq))
      .limit(30);

    const summaries = await db
      .select()
      .from(inningsSummaries)
      .where(eq(inningsSummaries.matchId, id))
      .orderBy(asc(inningsSummaries.innings));

    const orderedRecent = [...recentBalls].reverse();
    const cycleBalls = await fetchCycleBalls(id, engine.cycleStartSeq ?? 0);

    return {
      match: {
        ...matchRow,
        isDemo: matchRow.id === 'demo',
      },
      scoreboard: {
        innings: stateRow.innings,
        totalRuns: stateRow.totalRuns,
        wickets: stateRow.wickets,
        legalBalls: stateRow.legalBalls,
        overs: formatOvers(stateRow.legalBalls),
        currentRunRate: stateRow.currentRunRate,
        target: stateRow.target,
        striker: stateRow.striker,
        nonStriker: stateRow.nonStriker,
        currentBowler: stateRow.currentBowler,
        partnership: stateRow.partnership,
        lastSeq: engine.lastSeq,
      },
      engineState: engine,
      recentBalls: orderedRecent,
      inningsSummaries: summaries,
      matchPulse: computeMatchPulseSnapshot(engine, cycleBalls),
    };
  });

  app.get<{ Params: { id: string } }>('/api/matches/:id/pulse', async (request, reply) => {
    const { id } = request.params;
    const pulse = await getMatchPulseForMatch(id);
    if (!pulse) {
      return reply.code(404).send({ error: 'NotFound', message: `Match '${id}' not found.` });
    }
    return { matchId: id, pulse };
  });

  app.get<{ Params: { id: string }; Querystring: { since?: string } }>(
    '/api/matches/:id/balls',
    async (request, reply) => {
      const { id } = request.params;
      const sinceNum = Number(request.query.since ?? '0');
      if (!Number.isFinite(sinceNum) || sinceNum < 0) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'Query parameter "since" must be a non-negative integer.',
        });
      }
      const since = Math.floor(sinceNum);

      const matchExists = await db.query.matches.findFirst({
        where: eq(matches.id, id),
        columns: { id: true },
      });
      if (!matchExists) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Match '${id}' not found.`,
        });
      }

      const rows = await db
        .select({
          seq: balls.seq,
          matchId: balls.matchId,
          innings: balls.innings,
          overNumber: balls.overNumber,
          ballInOver: balls.ballInOver,
          batter: balls.batter,
          bowler: balls.bowler,
          runsBat: balls.runsBat,
          extras: balls.extras,
          totalRuns: balls.totalRuns,
          extraType: balls.extraType,
          isLegal: balls.isLegal,
          isWicket: balls.isWicket,
          wicketType: balls.wicketType,
          dismissedPlayer: balls.dismissedPlayer,
          commentaryStatus: balls.commentaryStatus,
          createdAt: balls.createdAt,
          commentaryText: commentary.text,
          commentarySource: commentary.source,
        })
        .from(balls)
        .leftJoin(
          commentary,
          and(eq(commentary.matchId, balls.matchId), eq(commentary.ballSeq, balls.seq))
        )
        .where(and(eq(balls.matchId, id), gt(balls.seq, since)))
        .orderBy(asc(balls.seq));

      return {
        balls: rows.map((r) => ({
          seq: r.seq,
          matchId: r.matchId,
          innings: r.innings,
          over: r.overNumber,
          ballInOver: r.ballInOver,
          batter: r.batter,
          bowler: r.bowler,
          runsBat: r.runsBat,
          extras: r.extras,
          totalRuns: r.totalRuns,
          extraType: r.extraType,
          isLegal: r.isLegal,
          wicket: r.isWicket,
          wicketType: r.wicketType,
          dismissedPlayer: r.dismissedPlayer,
          commentary: r.commentaryText ?? null,
          commentarySource: r.commentarySource ?? r.commentaryStatus,
          committedAt: r.createdAt.toISOString(),
        })),
      };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/simulate',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const { id } = request.params;
      const parsed = SimulateBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'Invalid simulation delivery payload',
          details: parsed.error.flatten().fieldErrors,
        });
      }

      const matchExists = await db.query.matches.findFirst({
        where: eq(matches.id, id),
        columns: { id: true },
      });
      if (!matchExists) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Match '${id}' not found.`,
        });
      }

      const result = await commitDelivery(id, parsed.data);
      return reply.code(201).send(result);
    }
  );
}
