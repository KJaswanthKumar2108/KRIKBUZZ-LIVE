import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { CreatePredictionRequestSchema } from '@krikbuzz/shared';
import type { MatchEngineState } from '@krikbuzz/cricket-engine';
import { db } from '../../database/client.js';
import { balls, matches, predictions, users } from '../../database/schema.js';
import { requireAuth } from '../../middleware/auth.js';

export async function predictionRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/predictions',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id: matchId } = request.params;
      const parsed = CreatePredictionRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'Invalid prediction payload',
          details: parsed.error.flatten().fieldErrors,
        });
      }

      const { innings, over, bucket } = parsed.data;
      const userId = request.user!.id;

      try {
        const created = await db.transaction(async (tx) => {
          // Lock match_state to evaluate over-lock boundary transactionally
          const locked = await tx.execute(
            sql`SELECT innings, legal_balls, engine_state FROM match_state WHERE match_id = ${matchId} FOR UPDATE`
          );

          if (locked.rows.length === 0) {
            return { errorStatus: 404 as const, error: 'NotFound', message: 'Match not found.' };
          }

          const currentInnings = Number(locked.rows[0].innings);
          const legalBalls = Number(locked.rows[0].legal_balls);
          const engine = locked.rows[0].engine_state as MatchEngineState;
          const currentOver = Math.floor(legalBalls / 6);

          if (engine.status === 'completed' || over >= engine.maxOvers) {
            return {
              errorStatus: 409 as const,
              error: 'PredictionLocked',
              message: 'Predictions are closed for this over.',
            };
          }

          if (innings < currentInnings || (innings === currentInnings && over < currentOver)) {
            return {
              errorStatus: 409 as const,
              error: 'PredictionLocked',
              message: 'Cannot predict an over that has already completed or started.',
            };
          }

          if (innings === currentInnings && over === currentOver) {
            // Check if any delivery (even illegal) has already been bowled in this over
            const cycleStartSeq = engine.cycleStartSeq ?? 0;
            const [existingBall] = await tx
              .select({ id: balls.id })
              .from(balls)
              .where(
                and(
                  eq(balls.matchId, matchId),
                  eq(balls.innings, innings),
                  eq(balls.overNumber, over),
                  gt(balls.seq, cycleStartSeq)
                )
              )
              .limit(1);

            if (legalBalls % 6 > 0 || existingBall) {
              return {
                errorStatus: 409 as const,
                error: 'PredictionLocked',
                message: 'Over has already started; predictions are locked.',
              };
            }
          }

          const [row] = await tx
            .insert(predictions)
            .values({
              userId,
              matchId,
              innings,
              overNumber: over,
              bucket,
              status: 'pending',
              points: 0,
            })
            .returning();

          return { prediction: row };
        });

        if ('errorStatus' in created && created.errorStatus) {
          return reply.code(created.errorStatus).send({
            error: created.error,
            message: created.message,
          });
        }

        return reply.code(201).send({ prediction: created.prediction });
      } catch (err: unknown) {
        const pgCode = (err as { code?: string })?.code;
        if (pgCode === '23505') {
          return reply.code(409).send({
            error: 'DuplicatePrediction',
            message: 'You have already submitted a prediction for this over.',
          });
        }
        throw err;
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/predictions/me',
    { preHandler: requireAuth },
    async (request) => {
      const { id: matchId } = request.params;
      const rows = await db
        .select()
        .from(predictions)
        .where(and(eq(predictions.matchId, matchId), eq(predictions.userId, request.user!.id)))
        .orderBy(desc(predictions.innings), desc(predictions.overNumber));

      return { predictions: rows };
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/leaderboard',
    async (request, reply) => {
      const { id: matchId } = request.params;
      const matchExists = await db.query.matches.findFirst({
        where: eq(matches.id, matchId),
        columns: { id: true },
      });
      if (!matchExists) {
        return reply.code(404).send({ error: 'NotFound', message: 'Match not found.' });
      }

      const rows = await db
        .select({
          userId: users.id,
          userName: users.name,
          totalPoints: sql<number>`coalesce(sum(${predictions.points}), 0)::int`,
          correctPredictions: sql<number>`count(*) filter (where ${predictions.points} = 10)::int`,
          predictionCount: sql<number>`count(*)::int`,
          scoredCount: sql<number>`count(*) filter (where ${predictions.status} = 'scored')::int`,
          earliestScoredAt: sql<string | null>`min(${predictions.scoredAt})::text`,
        })
        .from(predictions)
        .innerJoin(users, eq(users.id, predictions.userId))
        .where(eq(predictions.matchId, matchId))
        .groupBy(users.id, users.name)
        .orderBy(
          sql`coalesce(sum(${predictions.points}), 0) DESC`,
          sql`count(*) filter (where ${predictions.points} = 10) DESC`,
          sql`min(${predictions.scoredAt}) ASC NULLS LAST`,
          users.id
        )
        .limit(50);

      const leaderboard = rows.map((row, idx) => ({
        rank: idx + 1,
        userId: row.userId,
        userName: row.userName,
        totalPoints: row.totalPoints,
        correctPredictions: row.correctPredictions,
        predictionCount: row.predictionCount,
        accuracyPercentage:
          row.scoredCount > 0
            ? Number(((row.correctPredictions / row.scoredCount) * 100).toFixed(1))
            : 0,
      }));

      return { leaderboard };
    }
  );
}
