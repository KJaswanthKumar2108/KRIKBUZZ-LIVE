import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  doublePrecision,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull().default('fan'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('users_email_unique_idx').on(table.email),
    check('users_role_check', sql`${table.role} IN ('fan', 'admin')`),
  ]
);

export const matches = pgTable(
  'matches',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    format: text('format').notNull().default('T20'),
    status: text('status').notNull().default('live'),
    currentInnings: integer('current_innings').notNull().default(1),
    currentOver: integer('current_over').notNull().default(0),
    currentLegalBall: integer('current_legal_ball').notNull().default(0),
    dataSource: text('data_source').notNull().default('SIMULATOR'),
    providerName: text('provider_name'),
    providerMatchId: text('provider_match_id'),
    providerAttribution: text('provider_attribution'),
    providerAttributionUrl: text('provider_attribution_url'),
    hasBallByBall: boolean('has_ball_by_ball').notNull().default(false),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    snapshotHash: text('snapshot_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('matches_provider_match_unique_idx').on(table.providerName, table.providerMatchId),
    index('matches_data_source_idx').on(table.dataSource, table.status),
  ]
);

export const matchState = pgTable('match_state', {
  matchId: text('match_id')
    .primaryKey()
    .references(() => matches.id, { onDelete: 'cascade' }),
  innings: integer('innings').notNull().default(1),
  totalRuns: integer('total_runs').notNull().default(0),
  wickets: integer('wickets').notNull().default(0),
  legalBalls: integer('legal_balls').notNull().default(0),
  currentRunRate: doublePrecision('current_run_rate').notNull().default(0),
  target: integer('target'),
  striker: text('striker').notNull(),
  nonStriker: text('non_striker').notNull(),
  currentBowler: text('current_bowler').notNull(),
  partnership: jsonb('partnership').notNull(),
  engineState: jsonb('engine_state').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const balls = pgTable(
  'balls',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    innings: integer('innings').notNull(),
    overNumber: integer('over_number').notNull(),
    ballInOver: integer('ball_in_over').notNull(),
    batter: text('batter').notNull(),
    bowler: text('bowler').notNull(),
    runsBat: integer('runs_bat').notNull().default(0),
    extras: integer('extras').notNull().default(0),
    totalRuns: integer('total_runs').notNull().default(0),
    extraType: text('extra_type').notNull().default('none'),
    isLegal: boolean('is_legal').notNull().default(true),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type').notNull().default('none'),
    dismissedPlayer: text('dismissed_player'),
    commentaryStatus: text('commentary_status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('balls_match_seq_unique_idx').on(table.matchId, table.seq),
    index('balls_match_seq_idx').on(table.matchId, table.seq),
    index('balls_match_innings_over_idx').on(table.matchId, table.innings, table.overNumber),
  ]
);

export const predictions = pgTable(
  'predictions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    innings: integer('innings').notNull(),
    overNumber: integer('over_number').notNull(),
    bucket: text('bucket').notNull(),
    status: text('status').notNull().default('pending'),
    points: integer('points').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    scoredAt: timestamp('scored_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('predictions_user_match_innings_over_unique_idx').on(
      table.userId,
      table.matchId,
      table.innings,
      table.overNumber
    ),
    check('predictions_bucket_check', sql`${table.bucket} IN ('0-5', '6-10', '11+')`),
  ]
);

export const predictionResults = pgTable(
  'prediction_results',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    innings: integer('innings').notNull(),
    overNumber: integer('over_number').notNull(),
    actualRuns: integer('actual_runs').notNull(),
    actualBucket: text('actual_bucket').notNull(),
    scoredAt: timestamp('scored_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('prediction_results_match_innings_over_unique_idx').on(
      table.matchId,
      table.innings,
      table.overNumber
    ),
  ]
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    moderationStatus: text('moderation_status').notNull().default('approved'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('chat_messages_match_created_idx').on(table.matchId, table.createdAt)]
);

export const commentary = pgTable(
  'commentary',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    ballSeq: integer('ball_seq').notNull(),
    text: text('text').notNull(),
    source: text('source').notNull().default('llm'),
    status: text('status').notNull().default('completed'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('commentary_match_ball_seq_unique_idx').on(table.matchId, table.ballSeq)]
);

export const eventOutbox = pgTable(
  'event_outbox',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventType: text('event_type').notNull(),
    matchId: text('match_id').notNull(),
    aggregateSeq: integer('aggregate_seq').notNull(),
    payload: jsonb('payload').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    attempts: integer('attempts').notNull().default(0),
  },
  (table) => [
    index('event_outbox_unprocessed_idx').on(table.publishedAt, table.createdAt),
    index('event_outbox_match_seq_idx').on(table.matchId, table.aggregateSeq),
  ]
);

export const aiAuditLogs = pgTable(
  'ai_audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    operationType: text('operation_type').notNull(),
    matchId: text('match_id'),
    status: text('status').notNull(),
    durationMs: integer('duration_ms').notNull().default(0),
    fallbackUsed: boolean('fallback_used').notNull().default(false),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('ai_audit_logs_op_created_idx').on(table.operationType, table.createdAt)]
);

export const inningsSummaries = pgTable(
  'innings_summaries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    innings: integer('innings').notNull(),
    battingTeam: text('batting_team').notNull(),
    totalRuns: integer('total_runs').notNull(),
    wickets: integer('wickets').notNull(),
    overs: text('overs').notNull(),
    summaryText: text('summary_text').notNull(),
    highlights: jsonb('highlights').notNull(),
    battingStats: jsonb('batting_stats').notNull(),
    bowlingStats: jsonb('bowling_stats').notNull(),
    source: text('source').notNull().default('llm'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('innings_summaries_match_innings_unique_idx').on(table.matchId, table.innings)]
);

export const notificationPreferences = pgTable('notification_preferences', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(true),
  wickets: boolean('wickets').notNull().default(true),
  sixes: boolean('sixes').notNull().default(true),
  fours: boolean('fours').notNull().default(false),
  milestones: boolean('milestones').notNull().default(true),
  overs: boolean('overs').notNull().default(false),
  inningsBreaks: boolean('innings_breaks').notNull().default(true),
  matchResults: boolean('match_results').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const matchAlertSubscriptions = pgTable(
  'match_alert_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('match_alert_subs_user_match_unique_idx').on(table.userId, table.matchId),
    index('match_alert_subs_match_idx').on(table.matchId),
  ]
);

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('push_subscriptions_endpoint_unique_idx').on(table.endpoint),
    index('push_subscriptions_user_idx').on(table.userId),
  ]
);

export const alertDeliveries = pgTable(
  'alert_deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventKey: text('event_key').notNull(),
    matchId: text('match_id').notNull(),
    ballSeq: integer('ball_seq').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    sentCount: integer('sent_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('alert_deliveries_event_key_unique_idx').on(table.eventKey),
    index('alert_deliveries_match_seq_idx').on(table.matchId, table.ballSeq),
  ]
);

export const fantasyTeams = pgTable(
  'fantasy_teams',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    playerIds: jsonb('player_ids').notNull(),
    captainId: text('captain_id').notNull(),
    viceCaptainId: text('vice_captain_id').notNull(),
    ruleVersion: text('rule_version').notNull().default('v1'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('fantasy_teams_user_match_idx').on(table.userId, table.matchId)]
);

export const matchReactions = pgTable(
  'match_reactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    targetType: text('target_type').notNull().default('match'),
    targetId: text('target_id').notNull().default('match'),
    reaction: text('reaction').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('match_reactions_user_target_unique_idx').on(
      table.userId,
      table.matchId,
      table.targetType,
      table.targetId
    ),
    index('match_reactions_match_target_idx').on(table.matchId, table.targetType, table.targetId),
  ]
);

export const matchPolls = pgTable(
  'match_polls',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    allowVoteChange: boolean('allow_vote_change').notNull().default(true),
    status: text('status').notNull().default('open'),
    closesAt: timestamp('closes_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [index('match_polls_match_status_idx').on(table.matchId, table.status)]
);

export const matchPollOptions = pgTable(
  'match_poll_options',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pollId: uuid('poll_id')
      .notNull()
      .references(() => matchPolls.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    position: integer('position').notNull(),
  },
  (table) => [index('match_poll_options_poll_idx').on(table.pollId)]
);

export const matchPollVotes = pgTable(
  'match_poll_votes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pollId: uuid('poll_id')
      .notNull()
      .references(() => matchPolls.id, { onDelete: 'cascade' }),
    optionId: uuid('option_id')
      .notNull()
      .references(() => matchPollOptions.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('match_poll_votes_poll_user_unique_idx').on(table.pollId, table.userId)]
);

export const fanActivity = pgTable(
  'fan_activity',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    activityType: text('activity_type').notNull(),
    summary: text('summary').notNull(),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('fan_activity_match_created_idx').on(table.matchId, table.createdAt)]
);

export const fanEngagementLedger = pgTable(
  'fan_engagement_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    actionType: text('action_type').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    points: integer('points').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('fan_engagement_idempotency_unique_idx').on(table.idempotencyKey),
    index('fan_engagement_user_match_idx').on(table.userId, table.matchId),
  ]
);

export const fanBadges = pgTable(
  'fan_badges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    badgeKey: text('badge_key').notNull(),
    badgeName: text('badge_name').notNull(),
    awardedAt: timestamp('awarded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('fan_badges_user_match_key_unique_idx').on(
      table.userId,
      table.matchId,
      table.badgeKey
    ),
  ]
);

export const fanReports = pgTable(
  'fan_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    reporterId: uuid('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (table) => [index('fan_reports_match_status_idx').on(table.matchId, table.status)]
);


