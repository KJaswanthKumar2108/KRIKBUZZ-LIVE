import type { FastifyInstance } from 'fastify';
import { desc, eq } from 'drizzle-orm';
import {
  CreateFantasyTeamRequestSchema,
  FANTASY_RULES_DEFAULT,
  UpdateFantasyTeamRequestSchema,
} from '@krikbuzz/shared';
import {
  computeFantasyPlayerIntelligence,
  computeMatchPulseSnapshot,
  formatOvers,
  generateFantasyRecommendations,
  getDemoPlayerPool,
  validateFantasyTeam,
  type MatchEngineState,
} from '@krikbuzz/cricket-engine';
import { db } from '../../database/client.js';
import { fantasyTeams, matches, matchState } from '../../database/schema.js';
import { requireAuth } from '../../middleware/auth.js';
import { fetchCycleBalls } from '../matches/pulse-service.js';

export async function fantasyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/fantasy/matches', async () => {
    const rows = await db
      .select({
        id: matches.id,
        name: matches.name,
        format: matches.format,
        status: matches.status,
        currentInnings: matches.currentInnings,
        legalBalls: matchState.legalBalls,
        totalRuns: matchState.totalRuns,
        wickets: matchState.wickets,
      })
      .from(matches)
      .leftJoin(matchState, eq(matchState.matchId, matches.id));

    return {
      matches: rows.map((r) => ({
        ...r,
        overs: formatOvers(r.legalBalls ?? 0),
        isDemo: r.id === 'demo',
      })),
      rules: FANTASY_RULES_DEFAULT,
    };
  });

  app.get<{ Params: { matchId: string } }>(
    '/api/fantasy/matches/:matchId/players',
    async (request, reply) => {
      const { matchId } = request.params;
      const stateRow = await db.query.matchState.findFirst({
        where: eq(matchState.matchId, matchId),
      });
      if (!stateRow) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Match '${matchId}' not found.`,
        });
      }

      const engine = stateRow.engineState as MatchEngineState;
      const cycleBalls = await fetchCycleBalls(matchId, engine.cycleStartSeq ?? 0);
      const pool = getDemoPlayerPool();
      const players = computeFantasyPlayerIntelligence(engine, cycleBalls, pool);
      const matchPulse = computeMatchPulseSnapshot(engine, cycleBalls);

      return {
        matchId,
        isDemo: matchId === 'demo',
        dataProvenance: 'demo_simulated',
        rules: FANTASY_RULES_DEFAULT,
        players,
        matchPulse,
      };
    }
  );

  app.get<{ Params: { matchId: string } }>(
    '/api/fantasy/matches/:matchId/recommendations',
    async (request, reply) => {
      const { matchId } = request.params;
      const stateRow = await db.query.matchState.findFirst({
        where: eq(matchState.matchId, matchId),
      });
      if (!stateRow) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Match '${matchId}' not found.`,
        });
      }

      const engine = stateRow.engineState as MatchEngineState;
      const cycleBalls = await fetchCycleBalls(matchId, engine.cycleStartSeq ?? 0);
      const pool = getDemoPlayerPool();
      const players = computeFantasyPlayerIntelligence(engine, cycleBalls, pool);
      const recommendations = generateFantasyRecommendations(
        players,
        cycleBalls.length,
        FANTASY_RULES_DEFAULT
      );

      return {
        matchId,
        isDemo: matchId === 'demo',
        rules: FANTASY_RULES_DEFAULT,
        recommendations,
      };
    }
  );

  app.get('/api/fantasy/teams', { preHandler: requireAuth }, async (request) => {
    const rows = await db
      .select()
      .from(fantasyTeams)
      .where(eq(fantasyTeams.userId, request.user!.id))
      .orderBy(desc(fantasyTeams.updatedAt));

    return { teams: rows };
  });

  app.post('/api/fantasy/teams', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = CreateFantasyTeamRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'ValidationError',
        message: 'Invalid fantasy team payload',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const { matchId, name, playerIds, captainId, viceCaptainId } = parsed.data;
    const matchExists = await db.query.matches.findFirst({
      where: eq(matches.id, matchId),
      columns: { id: true },
    });
    if (!matchExists) {
      return reply.code(404).send({ error: 'NotFound', message: `Match '${matchId}' not found.` });
    }

    const pool = getDemoPlayerPool();
    const validation = validateFantasyTeam(
      { playerIds, captainId, viceCaptainId },
      pool,
      FANTASY_RULES_DEFAULT
    );
    if (!validation.valid) {
      return reply.code(400).send({
        error: 'FantasyValidationError',
        message: validation.errors[0] ?? 'Team does not satisfy XI rules.',
        errors: validation.errors,
      });
    }

    const [created] = await db.transaction(async (tx) => {
      return tx
        .insert(fantasyTeams)
        .values({
          userId: request.user!.id,
          matchId,
          name,
          playerIds,
          captainId,
          viceCaptainId,
          ruleVersion: FANTASY_RULES_DEFAULT.ruleVersion,
        })
        .returning();
    });

    return reply.code(201).send({ team: created });
  });

  app.get<{ Params: { teamId: string } }>(
    '/api/fantasy/teams/:teamId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { teamId } = request.params;
      const team = await db.query.fantasyTeams.findFirst({
        where: eq(fantasyTeams.id, teamId),
      });
      if (!team) {
        return reply.code(404).send({ error: 'NotFound', message: 'Fantasy team not found.' });
      }
      if (team.userId !== request.user!.id) {
        return reply.code(403).send({
          error: 'Forbidden',
          message: 'You do not have permission to access this fantasy team.',
        });
      }
      return { team };
    }
  );

  app.put<{ Params: { teamId: string } }>(
    '/api/fantasy/teams/:teamId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { teamId } = request.params;
      const parsed = UpdateFantasyTeamRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'Invalid fantasy team update payload',
          details: parsed.error.flatten().fieldErrors,
        });
      }

      const existing = await db.query.fantasyTeams.findFirst({
        where: eq(fantasyTeams.id, teamId),
      });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Fantasy team not found.' });
      }
      if (existing.userId !== request.user!.id) {
        return reply.code(403).send({
          error: 'Forbidden',
          message: 'You can only modify your own fantasy teams.',
        });
      }

      const { name, playerIds, captainId, viceCaptainId } = parsed.data;
      const pool = getDemoPlayerPool();
      const validation = validateFantasyTeam(
        { playerIds, captainId, viceCaptainId },
        pool,
        FANTASY_RULES_DEFAULT
      );
      if (!validation.valid) {
        return reply.code(400).send({
          error: 'FantasyValidationError',
          message: validation.errors[0] ?? 'Team does not satisfy XI rules.',
          errors: validation.errors,
        });
      }

      const [updated] = await db.transaction(async (tx) => {
        return tx
          .update(fantasyTeams)
          .set({
            name,
            playerIds,
            captainId,
            viceCaptainId,
            updatedAt: new Date(),
          })
          .where(eq(fantasyTeams.id, teamId))
          .returning();
      });

      return { team: updated };
    }
  );

  app.delete<{ Params: { teamId: string } }>(
    '/api/fantasy/teams/:teamId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { teamId } = request.params;
      const existing = await db.query.fantasyTeams.findFirst({
        where: eq(fantasyTeams.id, teamId),
      });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Fantasy team not found.' });
      }
      if (existing.userId !== request.user!.id) {
        return reply.code(403).send({
          error: 'Forbidden',
          message: 'You can only delete your own fantasy teams.',
        });
      }

      await db.delete(fantasyTeams).where(eq(fantasyTeams.id, teamId));
      return { deleted: true, teamId };
    }
  );
}
