import { z } from 'zod';

export type CricketProviderName = 'sportscore' | 'cricketdata';

export const NormalizedMatchStatusSchema = z.enum(['live', 'upcoming', 'completed']);
export type NormalizedMatchStatus = z.infer<typeof NormalizedMatchStatusSchema>;

export const NormalizedDeliverySchema = z.object({
  deliveryId: z.string().min(1),
  innings: z.number().int().min(1).max(4),
  overNumber: z.number().int().min(0).max(100),
  ballInOver: z.number().int().min(0).max(6),
  batter: z.string().min(1),
  bowler: z.string().min(1),
  runsBat: z.number().int().min(0).max(6),
  extras: z.number().int().min(0).max(7),
  totalRuns: z.number().int().min(0).max(12),
  extraType: z.enum(['none', 'wide', 'no_ball', 'bye', 'leg_bye']).default('none'),
  isLegal: z.boolean(),
  isWicket: z.boolean(),
  wicketType: z.enum(['none', 'bowled', 'caught', 'lbw', 'run_out', 'stumped']).default('none'),
  dismissedPlayer: z.string().nullable().default(null),
  commentaryText: z.string().nullable().default(null),
});
export type NormalizedDelivery = z.infer<typeof NormalizedDeliverySchema>;

export const NormalizedCricketMatchSchema = z.object({
  providerName: z.enum(['sportscore', 'cricketdata']),
  providerMatchId: z.string().min(1),
  internalMatchId: z.string().min(1),
  name: z.string().min(1),
  format: z.string().min(1).default('T20'),
  status: NormalizedMatchStatusSchema,
  competition: z.string().nullable().default(null),
  homeTeam: z.string().min(1),
  awayTeam: z.string().min(1),
  innings: z.number().int().min(1).max(4).default(1),
  totalRuns: z.number().int().min(0).default(0),
  wickets: z.number().int().min(0).max(10).default(0),
  legalBalls: z.number().int().min(0).default(0),
  overs: z.string().default('0.0'),
  currentRunRate: z.number().min(0).default(0),
  target: z.number().int().nullable().default(null),
  striker: z.string().default('Unavailable'),
  nonStriker: z.string().default('Unavailable'),
  currentBowler: z.string().default('Unavailable'),
  hasBallByBall: z.boolean().default(false),
  attributionText: z.string().min(1),
  attributionUrl: z.string().url(),
  startTime: z.string().nullable().default(null),
  updatedAt: z.string(),
});
export type NormalizedCricketMatch = z.infer<typeof NormalizedCricketMatchSchema>;

export interface ProviderHealthStatus {
  provider: CricketProviderName;
  configured: boolean;
  healthy: boolean;
  lastSuccessAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  rateLimitedUntil: string | null;
}

export interface CricketDataProvider {
  readonly name: CricketProviderName;
  readonly attributionText: string;
  readonly attributionUrl: string;
  isConfigured(): boolean;
  getLiveMatches(): Promise<NormalizedCricketMatch[]>;
  getFixtures(date?: string): Promise<NormalizedCricketMatch[]>;
  getMatchDetails(providerMatchId: string): Promise<NormalizedCricketMatch | null>;
  getScorecard(providerMatchId: string): Promise<{ match: NormalizedCricketMatch; innings: unknown[] } | null>;
  getBallByBall(providerMatchId: string): Promise<{ supported: boolean; deliveries: NormalizedDelivery[] }>;
  getProviderHealth(): ProviderHealthStatus;
}

export function parseOversToLegalBalls(oversInput: string | number | undefined | null): {
  overs: string;
  legalBalls: number;
} {
  if (oversInput === undefined || oversInput === null) {
    return { overs: '0.0', legalBalls: 0 };
  }
  const str = String(oversInput).trim();
  const match = str.match(/^(\d+)(?:\.([0-5]))?$/);
  if (!match) {
    return { overs: '0.0', legalBalls: 0 };
  }
  const completedOvers = Number(match[1]);
  const ballsInOver = Number(match[2] ?? 0);
  return {
    overs: `${completedOvers}.${ballsInOver}`,
    legalBalls: completedOvers * 6 + ballsInOver,
  };
}

export function buildRealMatchId(provider: CricketProviderName, providerMatchId: string): string {
  const safeId = providerMatchId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `real:${provider}:${safeId}`;
}
