import { z } from 'zod';

export const DEMO_MATCH_ID = 'demo' as const;

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export const CHAT_RATE_LIMIT = {
  maxMessages: 5,
  windowSeconds: 10,
} as const;

export const UserRoleSchema = z.enum(['fan', 'admin']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const SignupRequestSchema = z.object({
  email: z.string().trim().email('Valid email is required').max(255),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
});
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().trim().email('Valid email is required').max(255),
  password: z.string().min(1, 'Password is required').max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const UserDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().email(),
  role: UserRoleSchema,
});
export type UserDto = z.infer<typeof UserDtoSchema>;

export const AuthResponseSchema = z.object({
  token: z.string(),
  user: UserDtoSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const ExtraTypeSchema = z.enum(['none', 'wide', 'no_ball', 'bye', 'leg_bye']);
export type ExtraType = z.infer<typeof ExtraTypeSchema>;

export const WicketTypeSchema = z.enum([
  'none',
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
]);
export type WicketType = z.infer<typeof WicketTypeSchema>;

export const BallPayloadSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(0).max(50),
  ballInOver: z.number().int().min(0).max(6),
  batter: z.string(),
  bowler: z.string(),
  runsBat: z.number().int().min(0).max(6),
  extras: z.number().int().min(0).max(7),
  totalRuns: z.number().int().min(0).max(12),
  extraType: ExtraTypeSchema.optional(),
  isLegal: z.boolean(),
  wicket: z.boolean(),
  wicketType: WicketTypeSchema.optional(),
  dismissedPlayer: z.string().nullable().optional(),
  commentary: z.string().nullable().optional(),
  commentarySource: z.enum(['llm', 'fallback', 'pending']).optional(),
  committedAt: z.string().optional(),
  // Optional snapshot fields for live scoreboard sync
  totalScore: z.number().int().min(0).optional(),
  totalWickets: z.number().int().min(0).max(10).optional(),
  legalBalls: z.number().int().min(0).optional(),
  runRate: z.number().min(0).optional(),
  target: z.number().int().nullable().optional(),
  striker: z.string().optional(),
  nonStriker: z.string().optional(),
});
export type BallPayload = z.infer<typeof BallPayloadSchema>;

export const WsBallEventSchema = z.object({
  type: z.literal('ball'),
  seq: z.number().int().positive(),
  matchId: z.string(),
  ball: BallPayloadSchema,
});
export type WsBallEvent = z.infer<typeof WsBallEventSchema>;

export const WsCommentaryEventSchema = z.object({
  type: z.literal('commentary'),
  seq: z.number().int().positive(),
  matchId: z.string().optional(),
  text: z.string(),
  source: z.enum(['llm', 'fallback']).optional(),
});
export type WsCommentaryEvent = z.infer<typeof WsCommentaryEventSchema>;

export const WsChatEventSchema = z.object({
  type: z.literal('chat'),
  matchId: z.string(),
  message: z.object({
    id: z.string(),
    userId: z.string(),
    userName: z.string(),
    text: z.string(),
    createdAt: z.string(),
  }),
});
export type WsChatEvent = z.infer<typeof WsChatEventSchema>;

export const WsLeaderboardEventSchema = z.object({
  type: z.literal('leaderboard'),
  matchId: z.string(),
  innings: z.number().int(),
  overNumber: z.number().int(),
});
export type WsLeaderboardEvent = z.infer<typeof WsLeaderboardEventSchema>;

export const MatchPulseMomentSchema = z.object({
  seq: z.number().int(),
  innings: z.number().int(),
  over: z.number().int(),
  ballInOver: z.number().int(),
  type: z.enum(['wicket', 'boundary', 'milestone', 'over_complete', 'turning_point']),
  title: z.string(),
  impact: z.enum(['batting', 'bowling', 'neutral']),
});
export type MatchPulseMoment = z.infer<typeof MatchPulseMomentSchema>;

export const MatchPulseTimelinePointSchema = z.object({
  seq: z.number().int(),
  innings: z.number().int(),
  overLabel: z.string(),
  legalBalls: z.number().int(),
  battingTeamPct: z.number().min(0).max(100),
  bowlingTeamPct: z.number().min(0).max(100),
  momentumScore: z.number().min(-100).max(100),
  totalRuns: z.number().int(),
  wickets: z.number().int(),
});
export type MatchPulseTimelinePoint = z.infer<typeof MatchPulseTimelinePointSchema>;

export const MatchPulseSnapshotSchema = z.object({
  seq: z.number().int(),
  innings: z.number().int(),
  winProbability: z.object({
    battingTeam: z.string(),
    bowlingTeam: z.string(),
    battingTeamPct: z.number().min(0).max(100),
    bowlingTeamPct: z.number().min(0).max(100),
    favouredTeam: z.string().nullable(),
    isTied: z.boolean(),
    modelLabel: z.string(),
  }),
  momentum: z.object({
    score: z.number().min(-100).max(100),
    trend: z.enum(['batting', 'bowling', 'balanced']),
    shiftLabel: z.string(),
    recentRuns: z.number().int(),
    recentWickets: z.number().int(),
    recentBoundaries: z.number().int(),
    recentRunRate: z.number(),
  }),
  pressure: z.object({
    currentRunRate: z.number(),
    requiredRunRate: z.number().nullable(),
    wicketsRemaining: z.number().int(),
    ballsRemaining: z.number().int(),
    runsRequired: z.number().int().nullable(),
    recentScoringRate: z.number(),
    stage: z.enum(['powerplay', 'middle', 'death', 'completed']),
  }),
  explanation: z.string(),
  keyMoments: z.array(MatchPulseMomentSchema),
  timeline: z.array(MatchPulseTimelinePointSchema),
  highestSwing: z
    .object({
      seq: z.number().int(),
      overLabel: z.string(),
      delta: z.number(),
      description: z.string(),
    })
    .nullable(),
  // Legacy-compatible summary fields
  recentRuns: z.number().int(),
  recentWickets: z.number().int(),
  recentBoundaries: z.number().int(),
  recentRunRate: z.number(),
  currentRunRate: z.number(),
  requiredRunRate: z.number().nullable(),
  ballsRemaining: z.number().int(),
  observations: z.array(z.string()),
  winProbabilityEstimate: z
    .object({
      battingTeamPct: z.number().min(0).max(100),
      bowlingTeamPct: z.number().min(0).max(100),
      label: z.string(),
    })
    .nullable(),
});
export type MatchPulseSnapshot = z.infer<typeof MatchPulseSnapshotSchema>;

export const WsMatchPulseEventSchema = z.object({
  type: z.literal('matchpulse'),
  matchId: z.string(),
  seq: z.number().int(),
  pulse: MatchPulseSnapshotSchema,
});
export type WsMatchPulseEvent = z.infer<typeof WsMatchPulseEventSchema>;

export const FAN_REACTIONS = [
  { key: 'amazing', emoji: '🔥', label: 'Amazing' },
  { key: 'surprising', emoji: '😮', label: 'Surprising' },
  { key: 'support', emoji: '❤️', label: 'Support' },
  { key: 'funny', emoji: '😂', label: 'Funny' },
  { key: 'painful', emoji: '😭', label: 'Painful' },
  { key: 'cricket', emoji: '🏏', label: 'Cricket moment' },
] as const;

export const ReactionTypeSchema = z.enum([
  'amazing',
  'surprising',
  'support',
  'funny',
  'painful',
  'cricket',
]);
export type ReactionType = z.infer<typeof ReactionTypeSchema>;

export const WsFanJoinedEventSchema = z.object({
  type: z.literal('fan_joined'),
  matchId: z.string(),
  userName: z.string(),
  onlineCount: z.number().int(),
});

export const WsFanLeftEventSchema = z.object({
  type: z.literal('fan_left'),
  matchId: z.string(),
  onlineCount: z.number().int(),
});

export const WsReactionUpdatedEventSchema = z.object({
  type: z.literal('reaction_updated'),
  matchId: z.string(),
  targetType: z.enum(['match', 'moment']),
  targetId: z.string(),
  counts: z.record(z.number().int()),
});

export const WsPollCreatedEventSchema = z.object({
  type: z.literal('poll_created'),
  matchId: z.string(),
  pollId: z.string(),
  question: z.string(),
});

export const WsPollVoteUpdatedEventSchema = z.object({
  type: z.literal('poll_vote_updated'),
  matchId: z.string(),
  pollId: z.string(),
  totalVotes: z.number().int(),
});

export const WsPollClosedEventSchema = z.object({
  type: z.literal('poll_closed'),
  matchId: z.string(),
  pollId: z.string(),
});

export const WsFanActivityEventSchema = z.object({
  type: z.literal('fan_activity'),
  matchId: z.string(),
  activity: z.object({
    id: z.string(),
    activityType: z.string(),
    summary: z.string(),
    createdAt: z.string(),
  }),
});

export const WsFanBadgeAwardedEventSchema = z.object({
  type: z.literal('fan_badge_awarded'),
  matchId: z.string(),
  userId: z.string(),
  badgeKey: z.string(),
  badgeName: z.string(),
});

export const DataSourceSchema = z.enum(['SIMULATOR', 'REAL_PROVIDER']);
export type DataSource = z.infer<typeof DataSourceSchema>;

export const WsScoreUpdateEventSchema = z.object({
  type: z.literal('score_update'),
  matchId: z.string(),
  dataSource: z.literal('REAL_PROVIDER'),
  providerName: z.string(),
  status: z.string(),
  innings: z.number().int().min(1).max(4),
  totalRuns: z.number().int().min(0),
  wickets: z.number().int().min(0).max(10),
  overs: z.string(),
  legalBalls: z.number().int().min(0),
  currentRunRate: z.number().min(0),
  target: z.number().int().nullable(),
  striker: z.string(),
  nonStriker: z.string(),
  currentBowler: z.string(),
  hasBallByBall: z.boolean(),
  updatedAt: z.string(),
  attributionText: z.string().nullable().optional(),
  attributionUrl: z.string().nullable().optional(),
});
export type WsScoreUpdateEvent = z.infer<typeof WsScoreUpdateEventSchema>;

export const WsServerEventSchema = z.discriminatedUnion('type', [
  WsBallEventSchema,
  WsScoreUpdateEventSchema,
  WsCommentaryEventSchema,
  WsChatEventSchema,
  WsLeaderboardEventSchema,
  WsMatchPulseEventSchema,
  WsFanJoinedEventSchema,
  WsFanLeftEventSchema,
  WsReactionUpdatedEventSchema,
  WsPollCreatedEventSchema,
  WsPollVoteUpdatedEventSchema,
  WsPollClosedEventSchema,
  WsFanActivityEventSchema,
  WsFanBadgeAwardedEventSchema,
]);
export type WsServerEvent = z.infer<typeof WsServerEventSchema>;

export const PredictionBucketSchema = z.enum(PREDICTION_BUCKETS);

export const CreatePredictionRequestSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(0).max(19),
  bucket: PredictionBucketSchema,
});
export type CreatePredictionRequest = z.infer<typeof CreatePredictionRequestSchema>;

export const CreateChatMessageRequestSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty')
    .max(280, 'Message must be 280 characters or fewer'),
});
export type CreateChatMessageRequest = z.infer<typeof CreateChatMessageRequestSchema>;

export const ModerationResultSchema = z.object({
  decision: z.enum(['allow', 'reject']),
  category: z.enum(['clean', 'profanity', 'harassment', 'hate_speech', 'spam', 'prompt_injection', 'unsafe']),
  reason: z.string(),
});
export type ModerationResult = z.infer<typeof ModerationResultSchema>;

export const AskMatchRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Question must be at least 3 characters')
    .max(300, 'Question must be 300 characters or fewer'),
});
export type AskMatchRequest = z.infer<typeof AskMatchRequestSchema>;

export const AskMatchResponseSchema = z.object({
  answer: z.string(),
  provenance: z.enum(['verified_match_data', 'insufficient_data', 'unsupported_question']),
  facts: z.record(z.unknown()).optional(),
});
export type AskMatchResponse = z.infer<typeof AskMatchResponseSchema>;

export type ConnectionState = 'LIVE' | 'RECONNECTING' | 'CATCHING_UP' | 'OFFLINE';

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(
  predicted: PredictionBucket,
  actualRuns: number
): { points: number; isCorrect: boolean; isAdjacent: boolean; actualBucket: PredictionBucket } {
  const actualBucket = getBucketForRuns(actualRuns);
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const diff = Math.abs(predictedIdx - actualIdx);

  if (diff === 0) {
    return { points: 10, isCorrect: true, isAdjacent: false, actualBucket };
  }
  if (diff === 1) {
    return { points: 3, isCorrect: false, isAdjacent: true, actualBucket };
  }
  return { points: 0, isCorrect: false, isAdjacent: false, actualBucket };
}

// ============================================================================
// Smart Match Alerts & Web Push Contracts
// ============================================================================

export const AlertEventTypeSchema = z.enum([
  'wicket',
  'six',
  'four',
  'fifty',
  'hundred',
  'over_complete',
  'innings_break',
  'match_complete',
]);
export type AlertEventType = z.infer<typeof AlertEventTypeSchema>;

export const NotificationPreferencesSchema = z.object({
  enabled: z.boolean().default(true),
  wickets: z.boolean().default(true),
  sixes: z.boolean().default(true),
  fours: z.boolean().default(false),
  milestones: z.boolean().default(true),
  overs: z.boolean().default(false),
  inningsBreaks: z.boolean().default(true),
  matchResults: z.boolean().default(true),
});
export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;

export const UpdateNotificationPreferencesSchema = NotificationPreferencesSchema.partial();
export type UpdateNotificationPreferences = z.infer<typeof UpdateNotificationPreferencesSchema>;

export const PushSubscriptionInputSchema = z.object({
  endpoint: z.string().url('Valid push endpoint URL is required').max(2048),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(10, 'p256dh key is required').max(512),
    auth: z.string().min(8, 'auth key is required').max(256),
  }),
  userAgent: z.string().max(300).optional(),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInputSchema>;

export const DeletePushSubscriptionSchema = z.object({
  endpoint: z.string().url('Valid push endpoint URL is required').max(2048),
});
export type DeletePushSubscriptionInput = z.infer<typeof DeletePushSubscriptionSchema>;

export const AlertPushPayloadSchema = z.object({
  eventId: z.string(),
  eventType: AlertEventTypeSchema,
  matchId: z.string(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
  tag: z.string(),
  timestamp: z.string(),
});
export type AlertPushPayload = z.infer<typeof AlertPushPayloadSchema>;

// ============================================================================
// Krikbuzz XI Studio — Fantasy Team Builder Contracts
// ============================================================================

export const FantasyRoleSchema = z.enum(['wicketkeeper', 'batter', 'all_rounder', 'bowler']);
export type FantasyRole = z.infer<typeof FantasyRoleSchema>;

export const FantasyRulesConfigSchema = z.object({
  ruleVersion: z.string().default('v1'),
  teamSize: z.number().int().positive().default(11),
  maxPerTeam: z.number().int().positive().default(7),
  minWicketkeepers: z.number().int().nonnegative().default(1),
  minBatters: z.number().int().nonnegative().default(3),
  minAllRounders: z.number().int().nonnegative().default(1),
  minBowlers: z.number().int().nonnegative().default(3),
});
export type FantasyRulesConfig = z.infer<typeof FantasyRulesConfigSchema>;

export const FANTASY_RULES_DEFAULT: FantasyRulesConfig = {
  ruleVersion: 'v1',
  teamSize: 11,
  maxPerTeam: 7,
  minWicketkeepers: 1,
  minBatters: 3,
  minAllRounders: 1,
  minBowlers: 3,
};

export const CreateFantasyTeamRequestSchema = z.object({
  matchId: z.string().trim().min(1, 'Match ID is required').max(64),
  name: z
    .string()
    .trim()
    .min(2, 'Team name must be at least 2 characters')
    .max(60, 'Team name must be 60 characters or fewer'),
  playerIds: z.array(z.string().min(1)).min(1, 'Select players for your XI').max(22),
  captainId: z.string().min(1, 'Captain is required'),
  viceCaptainId: z.string().min(1, 'Vice-captain is required'),
});
export type CreateFantasyTeamRequest = z.infer<typeof CreateFantasyTeamRequestSchema>;

export const UpdateFantasyTeamRequestSchema = CreateFantasyTeamRequestSchema.omit({
  matchId: true,
});
export type UpdateFantasyTeamRequest = z.infer<typeof UpdateFantasyTeamRequestSchema>;

// ============================================================================
// Krikbuzz Fan Arena — Reactions, Polls, Engagement & Moderation Contracts
// ============================================================================

export const FAN_ENGAGEMENT_CONFIG = {
  points: {
    pollVote: 5,
    pollCreate: 5,
    chatMessage: 2,
    reaction: 1,
  },
  chatCooldownSeconds: 15,
  badges: [
    { key: 'matchday_regular', name: 'Matchday Regular', description: 'Completed 3+ community actions in a match' },
    { key: 'prediction_pro', name: 'Prediction Pro', description: 'Earned 10+ over prediction points' },
    { key: 'boundary_believer', name: 'Boundary Believer', description: 'Shared 3+ Amazing or Cricket reactions' },
    { key: 'wicket_watcher', name: 'Wicket Watcher', description: 'Reacted 2+ times with Surprising or Painful' },
    { key: 'community_champion', name: 'Community Champion', description: 'Earned 25+ Fan Engagement points' },
  ],
} as const;

export const UpsertReactionRequestSchema = z.object({
  targetType: z.enum(['match', 'moment']).default('match'),
  targetId: z.string().trim().min(1).max(80).default('match'),
  reaction: ReactionTypeSchema.nullable(),
});
export type UpsertReactionRequest = z.infer<typeof UpsertReactionRequestSchema>;

export const CreatePollRequestSchema = z.object({
  question: z.string().trim().min(5, 'Poll question must be at least 5 characters').max(140),
  options: z
    .array(z.string().trim().min(1).max(60))
    .min(2, 'Provide at least 2 options')
    .max(5, 'Maximum 5 options allowed'),
  allowVoteChange: z.boolean().default(true),
  closesInMinutes: z.number().int().min(1).max(240).optional(),
});
export type CreatePollRequest = z.infer<typeof CreatePollRequestSchema>;

export const VotePollRequestSchema = z.object({
  optionId: z.string().uuid('Valid optionId is required'),
});
export type VotePollRequest = z.infer<typeof VotePollRequestSchema>;

export const CreateReportRequestSchema = z.object({
  targetType: z.enum(['chat_message', 'poll', 'activity']),
  targetId: z.string().trim().min(1).max(128),
  reason: z.string().trim().min(4, 'Reason must be at least 4 characters').max(300),
});
export type CreateReportRequest = z.infer<typeof CreateReportRequestSchema>;

export const ReviewReportRequestSchema = z.object({
  status: z.enum(['reviewed_dismissed', 'reviewed_actioned']),
});
export type ReviewReportRequest = z.infer<typeof ReviewReportRequestSchema>;

// ============================================================================
// Krikbuzz AI Match Companion Contracts
// ============================================================================

export const CompanionHistoryTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(1000),
});

export const CompanionAskRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Question must be at least 3 characters')
    .max(400, 'Question must be 400 characters or fewer'),
  history: z.array(CompanionHistoryTurnSchema).max(6).optional().default([]),
});
export type CompanionAskRequest = z.infer<typeof CompanionAskRequestSchema>;

export const CompanionContextSchema = z.object({
  matchId: z.string(),
  matchName: z.string(),
  status: z.string(),
  isDemo: z.boolean(),
  innings: z.number().int(),
  battingTeam: z.string(),
  bowlingTeam: z.string(),
  totalRuns: z.number().int(),
  wickets: z.number().int(),
  overs: z.string(),
  legalBalls: z.number().int(),
  ballsRemaining: z.number().int(),
  wicketsRemaining: z.number().int(),
  currentRunRate: z.number(),
  target: z.number().int().nullable(),
  runsRequired: z.number().int().nullable(),
  requiredRunRate: z.number().nullable(),
  striker: z.string(),
  nonStriker: z.string(),
  currentBowler: z.string(),
  partnership: z.object({
    runs: z.number().int(),
    balls: z.number().int(),
    batter1: z.string(),
    batter2: z.string(),
  }),
  recentDeliveries: z.array(
    z.object({
      seq: z.number().int(),
      over: z.number().int(),
      ballInOver: z.number().int(),
      batter: z.string(),
      bowler: z.string(),
      runsBat: z.number().int(),
      extras: z.number().int(),
      totalRuns: z.number().int(),
      isWicket: z.boolean(),
      wicketType: z.string(),
    })
  ),
  topBatters: z.array(
    z.object({
      name: z.string(),
      runs: z.number().int(),
      balls: z.number().int(),
      fours: z.number().int(),
      sixes: z.number().int(),
      isOut: z.boolean(),
    })
  ),
  topBowlers: z.array(
    z.object({
      name: z.string(),
      overs: z.string(),
      runsConceded: z.number().int(),
      wickets: z.number().int(),
    })
  ),
  matchPulse: MatchPulseSnapshotSchema,
  suggestedQuestions: z.array(z.string()),
});
export type CompanionContext = z.infer<typeof CompanionContextSchema>;

export const CompanionStructuredSectionsSchema = z.object({
  explanation: z.string(),
  supportingFacts: z.array(z.string()),
  recentEvents: z.array(z.string()),
  outlook: z.string(),
});

export const CompanionAskResponseSchema = z.object({
  answer: z.string(),
  provenance: z.enum([
    'verified_match_data',
    'insufficient_data',
    'unsupported_question',
    'provider_unavailable',
  ]),
  sections: CompanionStructuredSectionsSchema.optional(),
  isAiGenerated: z.boolean(),
  disclaimer: z.string(),
});
export type CompanionAskResponse = z.infer<typeof CompanionAskResponseSchema>;

export const CompanionSummaryResponseSchema = z.object({
  summary: z.string(),
  phases: z.array(z.string()),
  turningPoints: z.array(z.string()),
  bowlingHighlights: z.array(z.string()),
  situation: z.string(),
  provenance: z.enum(['verified_match_data', 'insufficient_data', 'provider_unavailable']),
  isAiGenerated: z.boolean(),
});
export type CompanionSummaryResponse = z.infer<typeof CompanionSummaryResponseSchema>;




