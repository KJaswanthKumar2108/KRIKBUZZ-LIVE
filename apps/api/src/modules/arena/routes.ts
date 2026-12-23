import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import {
  CreatePollRequestSchema,
  CreateReportRequestSchema,
  FAN_ENGAGEMENT_CONFIG,
  ReviewReportRequestSchema,
  UpsertReactionRequestSchema,
  VotePollRequestSchema,
  type ReactionType,
} from '@krikbuzz/shared';
import { db } from '../../database/client.js';
import {
  fanActivity,
  fanBadges,
  fanEngagementLedger,
  fanReports,
  matches,
  matchPollOptions,
  matchPolls,
  matchPollVotes,
  matchReactions,
} from '../../database/schema.js';
import {
  extractBearerToken,
  requireAdmin,
  requireAuth,
  verifyJwt,
} from '../../middleware/auth.js';
import { pubsub } from '../../services/pubsub.js';
import { moderateChatMessage } from '../chat/moderation.js';
import { getMatchPulseForMatch } from '../matches/pulse-service.js';
import { awardEngagementPoints, recordFanActivity } from './engagement.js';

export function createArenaRoutes(getMatchConnectionCount: (matchId: string) => number) {
  return async function arenaRoutes(app: FastifyInstance): Promise<void> {
    // 1. Arena Room Overview (public read, optional auth for user-specific state)
    app.get<{ Params: { matchId: string } }>(
      '/api/arena/matches/:matchId',
      async (request, reply) => {
        const { matchId } = request.params;
        const matchRow = await db.query.matches.findFirst({
          where: eq(matches.id, matchId),
        });
        if (!matchRow) {
          return reply.code(404).send({ error: 'NotFound', message: `Match '${matchId}' not found.` });
        }

        const token = extractBearerToken(request.headers.authorization);
        const authUser = token ? verifyJwt(token) : null;

        // Auto-close expired open polls
        const now = new Date();
        const expiredPolls = await db
          .update(matchPolls)
          .set({ status: 'closed', closedAt: now })
          .where(
            and(
              eq(matchPolls.matchId, matchId),
              eq(matchPolls.status, 'open'),
              lte(matchPolls.closesAt, now)
            )
          )
          .returning({ id: matchPolls.id });

        for (const exp of expiredPolls) {
          void pubsub.publish(matchId, { type: 'poll_closed', matchId, pollId: exp.id });
        }

        const [reactionRows, pollRows, activityRows, pulse] = await Promise.all([
          db
            .select({
              targetType: matchReactions.targetType,
              targetId: matchReactions.targetId,
              reaction: matchReactions.reaction,
              count: sql<number>`count(*)::int`,
            })
            .from(matchReactions)
            .where(eq(matchReactions.matchId, matchId))
            .groupBy(matchReactions.targetType, matchReactions.targetId, matchReactions.reaction),
          db
            .select()
            .from(matchPolls)
            .where(eq(matchPolls.matchId, matchId))
            .orderBy(desc(matchPolls.createdAt))
            .limit(15),
          db
            .select({
              id: fanActivity.id,
              activityType: fanActivity.activityType,
              summary: fanActivity.summary,
              createdAt: fanActivity.createdAt,
            })
            .from(fanActivity)
            .where(eq(fanActivity.matchId, matchId))
            .orderBy(desc(fanActivity.createdAt))
            .limit(30),
          getMatchPulseForMatch(matchId),
        ]);

        // Aggregate reaction counts by targetKey
        const matchReactionCounts: Record<string, number> = {};
        const momentReactionCounts: Record<string, number> = {};
        for (const r of reactionRows) {
          if (r.targetType === 'match') {
            matchReactionCounts[r.reaction] = (matchReactionCounts[r.reaction] ?? 0) + r.count;
          } else {
            momentReactionCounts[r.targetId] = (momentReactionCounts[r.targetId] ?? 0) + r.count;
          }
        }

        // Load poll options & vote counts
        const pollIds = pollRows.map((p) => p.id);
        const optionsRows =
          pollIds.length > 0
            ? await db
                .select()
                .from(matchPollOptions)
                .where(inArray(matchPollOptions.pollId, pollIds))
            : [];
        const voteCountsRows =
          pollIds.length > 0
            ? await db
                .select({
                  pollId: matchPollVotes.pollId,
                  optionId: matchPollVotes.optionId,
                  count: sql<number>`count(*)::int`,
                })
                .from(matchPollVotes)
                .where(inArray(matchPollVotes.pollId, pollIds))
                .groupBy(matchPollVotes.pollId, matchPollVotes.optionId)
            : [];

        const voteCountMap = new Map<string, number>();
        for (const vc of voteCountsRows) {
          voteCountMap.set(vc.optionId, vc.count);
        }

        let myReactions: Array<{ targetType: string; targetId: string; reaction: string }> = [];
        const myVotesMap = new Map<string, string>();
        let myEngagement: {
          totalPoints: number;
          badges: Array<{ key: string; name: string; awardedAt: string }>;
        } | null = null;

        if (authUser) {
          const [userReacts, userVotes, userLedger, userBadges] = await Promise.all([
            db
              .select({
                targetType: matchReactions.targetType,
                targetId: matchReactions.targetId,
                reaction: matchReactions.reaction,
              })
              .from(matchReactions)
              .where(
                and(eq(matchReactions.matchId, matchId), eq(matchReactions.userId, authUser.id))
              ),
            pollIds.length > 0
              ? db
                  .select({
                    pollId: matchPollVotes.pollId,
                    optionId: matchPollVotes.optionId,
                  })
                  .from(matchPollVotes)
                  .where(
                    and(
                      eq(matchPollVotes.userId, authUser.id),
                      inArray(matchPollVotes.pollId, pollIds)
                    )
                  )
              : Promise.resolve([]),
            db
              .select({
                totalPoints: sql<number>`coalesce(sum(${fanEngagementLedger.points}), 0)::int`,
              })
              .from(fanEngagementLedger)
              .where(
                and(
                  eq(fanEngagementLedger.userId, authUser.id),
                  eq(fanEngagementLedger.matchId, matchId)
                )
              ),
            db
              .select({
                key: fanBadges.badgeKey,
                name: fanBadges.badgeName,
                awardedAt: fanBadges.awardedAt,
              })
              .from(fanBadges)
              .where(and(eq(fanBadges.userId, authUser.id), eq(fanBadges.matchId, matchId))),
          ]);

          myReactions = userReacts;
          for (const v of userVotes) {
            myVotesMap.set(v.pollId, v.optionId);
          }
          myEngagement = {
            totalPoints: userLedger[0]?.totalPoints ?? 0,
            badges: userBadges.map((b) => ({
              key: b.key,
              name: b.name,
              awardedAt: b.awardedAt.toISOString(),
            })),
          };
        }

        const polls = pollRows.map((p) => {
          const opts = optionsRows
            .filter((o) => o.pollId === p.id)
            .sort((a, b) => a.position - b.position)
            .map((o) => ({
              id: o.id,
              label: o.label,
              votes: voteCountMap.get(o.id) ?? 0,
            }));
          const totalVotes = opts.reduce((s, o) => s + o.votes, 0);
          return {
            id: p.id,
            matchId: p.matchId,
            createdBy: p.createdBy,
            question: p.question,
            allowVoteChange: p.allowVoteChange,
            status: p.status,
            closesAt: p.closesAt?.toISOString() ?? null,
            createdAt: p.createdAt.toISOString(),
            totalVotes,
            options: opts,
            myVoteOptionId: myVotesMap.get(p.id) ?? null,
          };
        });

        // Reuse MatchPulse Key Moments as Trending Moments with community reaction counts
        const trendingMoments = (pulse?.keyMoments ?? []).slice(0, 6).map((m) => ({
          ...m,
          targetId: `seq-${m.seq}`,
          reactionCount: momentReactionCounts[`seq-${m.seq}`] ?? 0,
        }));

        return {
          matchId,
          onlineFans: getMatchConnectionCount(matchId),
          matchReactionCounts,
          myMatchReaction:
            myReactions.find((r) => r.targetType === 'match' && r.targetId === 'match')
              ?.reaction ?? null,
          myMomentReactions: Object.fromEntries(
            myReactions
              .filter((r) => r.targetType === 'moment')
              .map((r) => [r.targetId, r.reaction])
          ),
          polls,
          trendingMoments,
          activity: activityRows.map((a) => ({
            id: a.id,
            activityType: a.activityType,
            summary: a.summary,
            createdAt: a.createdAt.toISOString(),
          })),
          myEngagement,
          engagementRules: FAN_ENGAGEMENT_CONFIG,
        };
      }
    );

    // 2. Live Match Reactions (Upsert or Remove)
    app.post<{ Params: { matchId: string } }>(
      '/api/arena/matches/:matchId/reactions',
      { preHandler: requireAuth },
      async (request, reply) => {
        const { matchId } = request.params;
        const parsed = UpsertReactionRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: 'ValidationError',
            message: 'Invalid reaction payload',
            details: parsed.error.flatten().fieldErrors,
          });
        }

        const matchExists = await db.query.matches.findFirst({
          where: eq(matches.id, matchId),
          columns: { id: true },
        });
        if (!matchExists) {
          return reply.code(404).send({ error: 'NotFound', message: 'Match not found.' });
        }

        const rl = await pubsub.checkRateLimit(
          `arena:react:${matchId}:${request.user!.id}`,
          10,
          10
        );
        if (!rl.allowed) {
          reply.header('Retry-After', String(rl.retryAfterSeconds));
          return reply.code(429).send({
            error: 'RateLimited',
            message: 'Too many reaction updates. Please slow down.',
            retryAfterSeconds: rl.retryAfterSeconds,
          });
        }

        const { targetType, targetId, reaction } = parsed.data;
        const userId = request.user!.id;

        const txOutcome = await db.transaction(async (tx) => {
          let newBadges: Array<{ key: string; name: string }> = [];
          if (reaction === null) {
            await tx
              .delete(matchReactions)
              .where(
                and(
                  eq(matchReactions.userId, userId),
                  eq(matchReactions.matchId, matchId),
                  eq(matchReactions.targetType, targetType),
                  eq(matchReactions.targetId, targetId)
                )
              );
          } else {
            await tx
              .insert(matchReactions)
              .values({
                userId,
                matchId,
                targetType,
                targetId,
                reaction,
                updatedAt: new Date(),
              })
              .onConflictDoUpdate({
                target: [
                  matchReactions.userId,
                  matchReactions.matchId,
                  matchReactions.targetType,
                  matchReactions.targetId,
                ],
                set: { reaction, updatedAt: new Date() },
              });

            const award = await awardEngagementPoints(tx, {
              userId,
              matchId,
              actionType: 'reaction',
              idempotencyKey: `reaction:${matchId}:${targetType}:${targetId}:${userId}`,
              points: FAN_ENGAGEMENT_CONFIG.points.reaction,
            });
            newBadges = award.newBadges;
          }

          const countRows = await tx
            .select({
              reaction: matchReactions.reaction,
              count: sql<number>`count(*)::int`,
            })
            .from(matchReactions)
            .where(
              and(
                eq(matchReactions.matchId, matchId),
                eq(matchReactions.targetType, targetType),
                eq(matchReactions.targetId, targetId)
              )
            )
            .groupBy(matchReactions.reaction);

          const counts: Record<string, number> = {};
          for (const row of countRows) {
            counts[row.reaction] = row.count;
          }

          return { counts, newBadges };
        });

        await pubsub.publish(matchId, {
          type: 'reaction_updated',
          matchId,
          targetType,
          targetId,
          counts: txOutcome.counts,
        });

        for (const badge of txOutcome.newBadges) {
          await pubsub.publish(matchId, {
            type: 'fan_badge_awarded',
            matchId,
            userId,
            badgeKey: badge.key,
            badgeName: badge.name,
          });
          await recordFanActivity(
            matchId,
            userId,
            'badge_awarded',
            `${request.user!.name} earned the "${badge.name}" badge!`
          );
        }

        return {
          targetType,
          targetId,
          reaction: reaction as ReactionType | null,
          counts: txOutcome.counts,
        };
      }
    );

    // 3. Create Poll (Authenticated + AI Moderation + Rate Limit)
    app.post<{ Params: { matchId: string } }>(
      '/api/arena/matches/:matchId/polls',
      { preHandler: requireAuth },
      async (request, reply) => {
        const { matchId } = request.params;
        const parsed = CreatePollRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: 'ValidationError',
            message: 'Invalid poll payload',
            details: parsed.error.flatten().fieldErrors,
          });
        }

        const matchExists = await db.query.matches.findFirst({
          where: eq(matches.id, matchId),
          columns: { id: true },
        });
        if (!matchExists) {
          return reply.code(404).send({ error: 'NotFound', message: 'Match not found.' });
        }

        const rl = await pubsub.checkRateLimit(
          `arena:poll_create:${matchId}:${request.user!.id}`,
          3,
          60
        );
        if (!rl.allowed) {
          reply.header('Retry-After', String(rl.retryAfterSeconds));
          return reply.code(429).send({
            error: 'RateLimited',
            message: 'Poll creation rate limit reached. Please wait a minute.',
            retryAfterSeconds: rl.retryAfterSeconds,
          });
        }

        // Moderate poll question & options
        const combinedText = `${parsed.data.question} | ${parsed.data.options.join(' | ')}`;
        const mod = await moderateChatMessage(matchId, combinedText);
        if (mod.decision === 'reject') {
          return reply.code(422).send({
            error: 'ModerationRejected',
            message: mod.reason || 'Poll content rejected by moderation.',
          });
        }

        const closesAt = parsed.data.closesInMinutes
          ? new Date(Date.now() + parsed.data.closesInMinutes * 60_000)
          : null;

        const created = await db.transaction(async (tx) => {
          const [poll] = await tx
            .insert(matchPolls)
            .values({
              matchId,
              createdBy: request.user!.id,
              question: parsed.data.question,
              allowVoteChange: parsed.data.allowVoteChange,
              status: 'open',
              closesAt,
            })
            .returning();

          const opts = await tx
            .insert(matchPollOptions)
            .values(
              parsed.data.options.map((label, idx) => ({
                pollId: poll.id,
                label,
                position: idx,
              }))
            )
            .returning();

          await awardEngagementPoints(tx, {
            userId: request.user!.id,
            matchId,
            actionType: 'poll_create',
            idempotencyKey: `poll_create:${poll.id}:${request.user!.id}`,
            points: FAN_ENGAGEMENT_CONFIG.points.pollCreate,
          });

          return { poll, options: opts };
        });

        await pubsub.publish(matchId, {
          type: 'poll_created',
          matchId,
          pollId: created.poll.id,
          question: created.poll.question,
        });
        await recordFanActivity(
          matchId,
          request.user!.id,
          'poll_created',
          `${request.user!.name} started a poll: "${created.poll.question}"`
        );

        return reply.code(201).send({
          poll: {
            ...created.poll,
            closesAt: created.poll.closesAt?.toISOString() ?? null,
            createdAt: created.poll.createdAt.toISOString(),
            options: created.options.map((o) => ({ id: o.id, label: o.label, votes: 0 })),
            totalVotes: 0,
            myVoteOptionId: null,
          },
        });
      }
    );

    // 4. Vote on Poll (Transactional + One-Vote-Per-User + Closure Check)
    app.post<{ Params: { pollId: string } }>(
      '/api/arena/polls/:pollId/vote',
      { preHandler: requireAuth },
      async (request, reply) => {
        const { pollId } = request.params;
        const parsed = VotePollRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: 'ValidationError',
            message: 'Invalid poll vote payload',
            details: parsed.error.flatten().fieldErrors,
          });
        }

        const rl = await pubsub.checkRateLimit(
          `arena:vote:${request.user!.id}`,
          10,
          10
        );
        if (!rl.allowed) {
          reply.header('Retry-After', String(rl.retryAfterSeconds));
          return reply.code(429).send({
            error: 'RateLimited',
            message: 'Too many vote requests. Please wait a moment.',
            retryAfterSeconds: rl.retryAfterSeconds,
          });
        }

        const outcome = await db.transaction(async (tx) => {
          const locked = await tx.execute(
            sql`SELECT id, match_id, status, allow_vote_change, closes_at FROM match_polls WHERE id = ${pollId} FOR UPDATE`
          );
          if (locked.rows.length === 0) {
            return { errorStatus: 404 as const, error: 'NotFound', message: 'Poll not found.' };
          }

          const pollRow = locked.rows[0] as {
            id: string;
            match_id: string;
            status: string;
            allow_vote_change: boolean;
            closes_at: Date | null;
          };

          if (pollRow.status !== 'open') {
            return {
              errorStatus: 409 as const,
              error: 'PollClosed',
              message: 'This poll is closed and no longer accepts votes.',
            };
          }

          if (pollRow.closes_at && new Date(pollRow.closes_at) <= new Date()) {
            await tx
              .update(matchPolls)
              .set({ status: 'closed', closedAt: new Date() })
              .where(eq(matchPolls.id, pollId));
            return {
              errorStatus: 409 as const,
              error: 'PollClosed',
              message: 'This poll has reached its deadline and is now closed.',
              justClosedMatchId: pollRow.match_id,
            };
          }

          const validOption = await tx.query.matchPollOptions.findFirst({
            where: and(
              eq(matchPollOptions.id, parsed.data.optionId),
              eq(matchPollOptions.pollId, pollId)
            ),
          });
          if (!validOption) {
            return {
              errorStatus: 400 as const,
              error: 'InvalidOption',
              message: 'Selected option does not belong to this poll.',
            };
          }

          const existingVote = await tx.query.matchPollVotes.findFirst({
            where: and(
              eq(matchPollVotes.pollId, pollId),
              eq(matchPollVotes.userId, request.user!.id)
            ),
          });

          if (existingVote) {
            if (!pollRow.allow_vote_change) {
              return {
                errorStatus: 409 as const,
                error: 'VoteLocked',
                message: 'You have already voted on this poll and vote changes are disabled.',
              };
            }
            await tx
              .update(matchPollVotes)
              .set({ optionId: parsed.data.optionId, updatedAt: new Date() })
              .where(eq(matchPollVotes.id, existingVote.id));
          } else {
            await tx.insert(matchPollVotes).values({
              pollId,
              optionId: parsed.data.optionId,
              userId: request.user!.id,
            });
          }

          const award = await awardEngagementPoints(tx, {
            userId: request.user!.id,
            matchId: pollRow.match_id,
            actionType: 'poll_vote',
            idempotencyKey: `poll_vote:${pollId}:${request.user!.id}`,
            points: FAN_ENGAGEMENT_CONFIG.points.pollVote,
          });

          const [countRow] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(matchPollVotes)
            .where(eq(matchPollVotes.pollId, pollId));

          return {
            matchId: pollRow.match_id,
            totalVotes: countRow?.count ?? 0,
            newBadges: award.newBadges,
          };
        });

        if ('errorStatus' in outcome && outcome.errorStatus) {
          if ('justClosedMatchId' in outcome && outcome.justClosedMatchId) {
            await pubsub.publish(outcome.justClosedMatchId, {
              type: 'poll_closed',
              matchId: outcome.justClosedMatchId,
              pollId,
            });
          }
          return reply.code(outcome.errorStatus).send({
            error: outcome.error,
            message: outcome.message,
          });
        }

        await pubsub.publish(outcome.matchId, {
          type: 'poll_vote_updated',
          matchId: outcome.matchId,
          pollId,
          totalVotes: outcome.totalVotes,
        });

        for (const badge of outcome.newBadges) {
          await pubsub.publish(outcome.matchId, {
            type: 'fan_badge_awarded',
            matchId: outcome.matchId,
            userId: request.user!.id,
            badgeKey: badge.key,
            badgeName: badge.name,
          });
        }

        return {
          pollId,
          optionId: parsed.data.optionId,
          totalVotes: outcome.totalVotes,
        };
      }
    );

    // 5. Close Poll (Creator or Admin only)
    app.post<{ Params: { pollId: string } }>(
      '/api/arena/polls/:pollId/close',
      { preHandler: requireAuth },
      async (request, reply) => {
        const { pollId } = request.params;
        const poll = await db.query.matchPolls.findFirst({
          where: eq(matchPolls.id, pollId),
        });
        if (!poll) {
          return reply.code(404).send({ error: 'NotFound', message: 'Poll not found.' });
        }
        if (poll.createdBy !== request.user!.id && request.user!.role !== 'admin') {
          return reply.code(403).send({
            error: 'Forbidden',
            message: 'Only the poll creator or an admin can close this poll.',
          });
        }

        if (poll.status !== 'closed') {
          await db
            .update(matchPolls)
            .set({ status: 'closed', closedAt: new Date() })
            .where(eq(matchPolls.id, pollId));

          await pubsub.publish(poll.matchId, {
            type: 'poll_closed',
            matchId: poll.matchId,
            pollId,
          });
          await recordFanActivity(
            poll.matchId,
            request.user!.id,
            'poll_closed',
            `Poll closed: "${poll.question}"`
          );
        }

        return { pollId, status: 'closed' };
      }
    );

    // 6. Fan Engagement Profile
    app.get<{ Params: { matchId: string } }>(
      '/api/arena/matches/:matchId/me',
      { preHandler: requireAuth },
      async (request) => {
        const { matchId } = request.params;
        const [ledgerRows, badgeRows] = await Promise.all([
          db
            .select({
              actionType: fanEngagementLedger.actionType,
              points: sql<number>`coalesce(sum(${fanEngagementLedger.points}), 0)::int`,
              count: sql<number>`count(*)::int`,
            })
            .from(fanEngagementLedger)
            .where(
              and(
                eq(fanEngagementLedger.userId, request.user!.id),
                eq(fanEngagementLedger.matchId, matchId)
              )
            )
            .groupBy(fanEngagementLedger.actionType),
          db
            .select()
            .from(fanBadges)
            .where(
              and(eq(fanBadges.userId, request.user!.id), eq(fanBadges.matchId, matchId))
            ),
        ]);

        const totalPoints = ledgerRows.reduce((s, r) => s + r.points, 0);
        return {
          matchId,
          totalPoints,
          breakdown: ledgerRows,
          badges: badgeRows.map((b) => ({
            key: b.badgeKey,
            name: b.badgeName,
            awardedAt: b.awardedAt.toISOString(),
          })),
          rules: FAN_ENGAGEMENT_CONFIG,
        };
      }
    );

    // 7. Report Inappropriate Content
    app.post<{ Params: { matchId: string } }>(
      '/api/arena/matches/:matchId/reports',
      { preHandler: requireAuth },
      async (request, reply) => {
        const { matchId } = request.params;
        const parsed = CreateReportRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: 'ValidationError',
            message: 'Invalid report payload',
            details: parsed.error.flatten().fieldErrors,
          });
        }

        const rl = await pubsub.checkRateLimit(`arena:report:${request.user!.id}`, 5, 60);
        if (!rl.allowed) {
          reply.header('Retry-After', String(rl.retryAfterSeconds));
          return reply.code(429).send({
            error: 'RateLimited',
            message: 'Too many reports submitted. Please wait before submitting another.',
          });
        }

        const [created] = await db
          .insert(fanReports)
          .values({
            matchId,
            reporterId: request.user!.id,
            targetType: parsed.data.targetType,
            targetId: parsed.data.targetId,
            reason: parsed.data.reason,
            status: 'pending',
          })
          .returning({ id: fanReports.id, status: fanReports.status });

        return reply.code(201).send({ report: created });
      }
    );

    // 8. Admin Moderation Review
    app.get('/api/arena/reports', { preHandler: requireAdmin }, async () => {
      const rows = await db
        .select({
          id: fanReports.id,
          matchId: fanReports.matchId,
          targetType: fanReports.targetType,
          targetId: fanReports.targetId,
          reason: fanReports.reason,
          status: fanReports.status,
          createdAt: fanReports.createdAt,
        })
        .from(fanReports)
        .orderBy(desc(fanReports.createdAt))
        .limit(50);

      return { reports: rows };
    });

    app.patch<{ Params: { reportId: string } }>(
      '/api/arena/reports/:reportId',
      { preHandler: requireAdmin },
      async (request, reply) => {
        const { reportId } = request.params;
        const parsed = ReviewReportRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: 'ValidationError',
            message: 'Invalid report review status',
          });
        }

        const [updated] = await db
          .update(fanReports)
          .set({
            status: parsed.data.status,
            reviewedBy: request.user!.id,
            reviewedAt: new Date(),
          })
          .where(eq(fanReports.id, reportId))
          .returning();

        if (!updated) {
          return reply.code(404).send({ error: 'NotFound', message: 'Report not found.' });
        }

        return { report: updated };
      }
    );
  };
}
