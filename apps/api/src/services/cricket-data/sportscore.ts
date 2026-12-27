import { z } from 'zod';
import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import {
  buildRealMatchId,
  NormalizedCricketMatchSchema,
  parseOversToLegalBalls,
  type CricketDataProvider,
  type NormalizedCricketMatch,
  type NormalizedDelivery,
  type ProviderHealthStatus,
} from './types.js';

const SportScoreMatchRawSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  name: z.string().optional(),
  status: z.string().optional(),
  status_type: z.string().optional(),
  format: z.string().optional(),
  tournament_name: z.string().optional(),
  league: z.string().optional(),
  start_at: z.string().optional(),
  home_team: z
    .object({
      name: z.string().optional(),
      short_name: z.string().optional(),
    })
    .optional(),
  away_team: z
    .object({
      name: z.string().optional(),
      short_name: z.string().optional(),
    })
    .optional(),
  home_score: z
    .object({
      runs: z.number().optional(),
      wickets: z.number().optional(),
      overs: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  away_score: z
    .object({
      runs: z.number().optional(),
      wickets: z.number().optional(),
      overs: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  current_innings: z.number().int().optional(),
  target: z.number().int().nullable().optional(),
  striker: z.string().optional(),
  non_striker: z.string().optional(),
  bowler: z.string().optional(),
  has_ball_by_ball: z.boolean().optional(),
});

const SportScoreListResponseSchema = z.object({
  data: z.array(SportScoreMatchRawSchema).default([]),
});

export type SportScoreFetchFn = (url: string, init: RequestInit) => Promise<Response>;

const defaultFetch: SportScoreFetchFn = (url, init) => fetch(url, init);

function mapStatus(statusType?: string, statusText?: string): 'live' | 'upcoming' | 'completed' {
  const s = `${statusType ?? ''} ${statusText ?? ''}`.toLowerCase();
  if (s.includes('inprogress') || s.includes('live') || s.includes('innings')) return 'live';
  if (s.includes('finished') || s.includes('ended') || s.includes('completed') || s.includes('result')) {
    return 'completed';
  }
  return 'upcoming';
}

export function normalizeSportScoreMatch(
  rawInput: unknown,
  attributionText = 'Powered by SportScore',
  attributionUrl = 'https://sportscore.com/'
): NormalizedCricketMatch | null {
  const parsed = SportScoreMatchRawSchema.safeParse(rawInput);
  if (!parsed.success) return null;

  const raw = parsed.data;
  const homeTeam = raw.home_team?.name?.trim() || raw.home_team?.short_name?.trim() || 'Home Team';
  const awayTeam = raw.away_team?.name?.trim() || raw.away_team?.short_name?.trim() || 'Away Team';
  const status = mapStatus(raw.status_type, raw.status);
  const innings = Math.min(4, Math.max(1, raw.current_innings ?? (raw.away_score?.runs !== undefined ? 2 : 1)));
  const activeScore = innings % 2 === 0 && raw.away_score ? raw.away_score : raw.home_score ?? raw.away_score;
  const totalRuns = Math.max(0, Math.round(activeScore?.runs ?? 0));
  const wickets = Math.min(10, Math.max(0, Math.round(activeScore?.wickets ?? 0)));
  const { overs, legalBalls } = parseOversToLegalBalls(activeScore?.overs);
  const currentRunRate = legalBalls > 0 ? Number(((totalRuns * 6) / legalBalls).toFixed(2)) : 0;

  return NormalizedCricketMatchSchema.parse({
    providerName: 'sportscore',
    providerMatchId: raw.id,
    internalMatchId: buildRealMatchId('sportscore', raw.id),
    name: raw.name?.trim() || `${homeTeam} vs ${awayTeam}`,
    format: raw.format?.trim() || 'T20',
    status,
    competition: raw.tournament_name?.trim() || raw.league?.trim() || null,
    homeTeam,
    awayTeam,
    innings,
    totalRuns,
    wickets,
    legalBalls,
    overs,
    currentRunRate,
    target: raw.target ?? null,
    striker: raw.striker?.trim() || 'Unavailable',
    nonStriker: raw.non_striker?.trim() || 'Unavailable',
    currentBowler: raw.bowler?.trim() || 'Unavailable',
    hasBallByBall: Boolean(raw.has_ball_by_ball),
    attributionText,
    attributionUrl,
    startTime: raw.start_at ?? null,
    updatedAt: new Date().toISOString(),
  });
}

export class SportScoreProvider implements CricketDataProvider {
  readonly name = 'sportscore' as const;
  readonly attributionText = 'Powered by SportScore';
  readonly attributionUrl = 'https://sportscore.com/';

  private lastSuccessAt: string | null = null;
  private lastError: string | null = null;
  private consecutiveFailures = 0;
  private rateLimitedUntilMs = 0;

  constructor(private readonly fetchFn: SportScoreFetchFn = defaultFetch) {}

  isConfigured(): boolean {
    return Boolean(env.SPORTSCORE_BASE_URL && env.SPORTSCORE_BASE_URL.trim().length > 0);
  }

  private async fetchJson(path: string, timeoutMs = 8000): Promise<unknown> {
    if (Date.now() < this.rateLimitedUntilMs) {
      throw Object.assign(new Error('SportScore rate limit cooldown active'), { status: 429 });
    }

    const base = env.SPORTSCORE_BASE_URL.replace(/\/+$/, '');
    const url = `${base}${path}`;

    let lastErr: unknown;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await this.fetchFn(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });

        if (res.status === 429) {
          this.rateLimitedUntilMs = Date.now() + 60_000;
          throw Object.assign(new Error('SportScore HTTP 429 rate limited'), { status: 429 });
        }

        if (res.status >= 500) {
          throw Object.assign(new Error(`SportScore HTTP ${res.status}`), { status: res.status });
        }

        if (!res.ok) {
          throw Object.assign(new Error(`SportScore HTTP ${res.status}`), { status: res.status, nonRetryable: true });
        }

        const data = await res.json();
        this.lastSuccessAt = new Date().toISOString();
        this.lastError = null;
        this.consecutiveFailures = 0;
        return data;
      } catch (err) {
        lastErr = err;
        const e = err as { status?: number; nonRetryable?: boolean };
        if (attempt === 1 && !e.nonRetryable && e.status !== 429) {
          await new Promise((r) => setTimeout(r, 400 + Math.floor(Math.random() * 250)));
          continue;
        }
        break;
      } finally {
        clearTimeout(timer);
      }
    }

    this.consecutiveFailures += 1;
    this.lastError = lastErr instanceof Error ? lastErr.message.slice(0, 140) : 'SportScore request failed';
    logger.warn(
      { provider: 'sportscore', path, error: this.lastError, consecutiveFailures: this.consecutiveFailures },
      'SportScore provider request failed'
    );
    throw lastErr;
  }

  async getLiveMatches(): Promise<NormalizedCricketMatch[]> {
    const raw = await this.fetchJson('/cricket/matches/live');
    const list = SportScoreListResponseSchema.safeParse(raw);
    if (!list.success) return [];
    return list.data.data
      .map((item) => normalizeSportScoreMatch(item, this.attributionText, this.attributionUrl))
      .filter((m): m is NormalizedCricketMatch => m !== null);
  }

  async getFixtures(date?: string): Promise<NormalizedCricketMatch[]> {
    const suffix = date ? `?date=${encodeURIComponent(date)}` : '';
    const raw = await this.fetchJson(`/cricket/matches/fixtures${suffix}`);
    const list = SportScoreListResponseSchema.safeParse(raw);
    if (!list.success) return [];
    return list.data.data
      .map((item) => normalizeSportScoreMatch(item, this.attributionText, this.attributionUrl))
      .filter((m): m is NormalizedCricketMatch => m !== null);
  }

  async getMatchDetails(providerMatchId: string): Promise<NormalizedCricketMatch | null> {
    const raw = await this.fetchJson(`/cricket/matches/${encodeURIComponent(providerMatchId)}`);
    const container = raw as { data?: unknown };
    return normalizeSportScoreMatch(container?.data ?? raw, this.attributionText, this.attributionUrl);
  }

  async getScorecard(
    providerMatchId: string
  ): Promise<{ match: NormalizedCricketMatch; innings: unknown[] } | null> {
    const match = await this.getMatchDetails(providerMatchId);
    if (!match) return null;
    return { match, innings: [] };
  }

  async getBallByBall(_providerMatchId: string): Promise<{ supported: boolean; deliveries: NormalizedDelivery[] }> {
    // SportScore free widget snapshot lists do not guarantee ball-by-ball delivery IDs
    return { supported: false, deliveries: [] };
  }

  getProviderHealth(): ProviderHealthStatus {
    return {
      provider: this.name,
      configured: this.isConfigured(),
      healthy: this.consecutiveFailures === 0 && Date.now() >= this.rateLimitedUntilMs,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      consecutiveFailures: this.consecutiveFailures,
      rateLimitedUntil: this.rateLimitedUntilMs > Date.now() ? new Date(this.rateLimitedUntilMs).toISOString() : null,
    };
  }
}
