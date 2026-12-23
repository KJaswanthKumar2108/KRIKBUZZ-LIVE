import { describe, it, expect } from 'vitest';
import {
  CreatePollRequestSchema,
  CreateReportRequestSchema,
  FAN_ENGAGEMENT_CONFIG,
  FAN_REACTIONS,
  UpsertReactionRequestSchema,
  VotePollRequestSchema,
  WsServerEventSchema,
} from '../../packages/shared/src/index.js';

describe('Fan Arena — Contracts & Schemas', () => {
  it('defines all 6 controlled reactions with text labels', () => {
    expect(FAN_REACTIONS).toHaveLength(6);
    for (const r of FAN_REACTIONS) {
      expect(r.label.length).toBeGreaterThan(2);
    }
    expect(
      UpsertReactionRequestSchema.safeParse({
        targetType: 'match',
        targetId: 'match',
        reaction: 'amazing',
      }).success
    ).toBe(true);
    expect(
      UpsertReactionRequestSchema.safeParse({
        targetType: 'match',
        targetId: 'match',
        reaction: 'invalid_emoji',
      }).success
    ).toBe(false);
  });

  it('validates poll creation, voting, and reporting schemas', () => {
    expect(
      CreatePollRequestSchema.safeParse({
        question: 'Who will win?',
        options: ['MUM', 'BLR'],
        allowVoteChange: true,
      }).success
    ).toBe(true);

    expect(
      CreatePollRequestSchema.safeParse({
        question: 'Too few options?',
        options: ['Only one'],
      }).success
    ).toBe(false);

    expect(VotePollRequestSchema.safeParse({ optionId: 'not-a-uuid' }).success).toBe(false);
    expect(
      CreateReportRequestSchema.safeParse({
        targetType: 'chat_message',
        targetId: 'msg-1',
        reason: 'Spam links',
      }).success
    ).toBe(true);
  });

  it('validates typed Fan Arena WebSocket events and engagement config', () => {
    expect(FAN_ENGAGEMENT_CONFIG.points.pollVote).toBeGreaterThan(0);
    expect(FAN_ENGAGEMENT_CONFIG.badges.length).toBeGreaterThanOrEqual(5);

    expect(
      WsServerEventSchema.safeParse({
        type: 'reaction_updated',
        matchId: 'demo',
        targetType: 'match',
        targetId: 'match',
        counts: { amazing: 3 },
      }).success
    ).toBe(true);

    expect(
      WsServerEventSchema.safeParse({
        type: 'poll_vote_updated',
        matchId: 'demo',
        pollId: 'p1',
        totalVotes: 12,
      }).success
    ).toBe(true);
  });
});
