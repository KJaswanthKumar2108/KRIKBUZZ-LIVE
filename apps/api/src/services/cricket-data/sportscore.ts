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

const SportScoreInningsSchema = z.object({
  runs: z.number().optional().default(0),
  wickets: z.number().optional().default(0),
  overs: z.union([z.string(), z.number()]).optional(),
  super_over: z.boolean().optional(),
});

const SportScoreMatchRawSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String).optional(),
  home: z.string().optional(),
  away: z.string().optional(),
  home_slug: z.string().optional(),
  away_slug: z.string().optional(),
  home_score: z.string().optional(),
  away_score: z.string().optional(),
  status: z.string().optional(),
  status_text: z.string().optional(),
  coverage_mlive: z.boolean().optional(),
  time: z.string().optional(),
  competition: z.string().optional(),
  competition_slug: z.string().optional(),
  url: z.string().optional(),
  home_innings: z.array(SportScoreInningsSchema).optional().default([]),
  away_innings: z.array(SportScoreInningsSchema).optional().default([]),
  result_text: z.string().optional(),
  winner: z.string().optional(),
  scorecard: z
    .object({
      innings: z.array(z.unknown()).optional(),
    })
    .optional(),
});

const SportScoreListResponseSchema = z.object({
  sport: z.string().optional(),
  date: z.string().optional(),
  count: z.number().optional(),
  matches: z.array(SportScoreMatchRawSchema).default([]),
});

const SportScoreDetailResponseSchema = z.object({
  sport: z.string().optional(),
  match: SportScoreMatchRawSchema.optional(),
  updated: z.union([z.string(), z.number()]).optional(),
});

export type SportScoreFetchFn = (url: string, init: RequestInit) => Promise<Response>;

const defaultFetch: SportScoreFetchFn = (url, init) => fetch(url, init);

function extractSlugFromUrl(url?: string, homeSlug?: string, awaySlug?: string, id?: string): string | null {
  if (url) {
    const m = url.match(/\/cricket\/match\/([^/?#]+)\/?/i);
    if (m?.[1]) return m[1].trim();
  }
  if (homeSlug && awaySlug) {
    return `${homeSlug}-vs-${awaySlug}`;
  }
  return id?.trim() || null;
}

function mapStatus(status?: string, statusText?: string): 'live' | 'upcoming' | 'completed' {
  const s = `${status ?? ''} ${statusText ?? ''}`.toLowerCase();
  if (s.includes('finished') || s.includes('ended') || s.includes('result') || s.includes('completed')) {
    return 'completed';
  }
  if (s.includes('live') || s.includes('inprogress') || s.includes('innings') || s.includes('in progress') || s.includes('end of day')) {
    return 'live';
  }
  return 'upcoming';
}

function inferFormat(competition?: string): string {
  const c = (competition ?? '').toLowerCase();
  if (c.includes('test') || c.includes('4-day') || c.includes('ranji') || c.includes('sheffield')) return 'TEST';
  if (c.includes('odi') || c.includes('one day') || c.includes('vijay hazare')) return 'ODI';
  return 'T20';
}

export function normalizeSportScoreMatch(
  rawInput: unknown,
  attributionText = 'Powered by SportScore',
  attributionUrl = 'https://sportscore.com/'
): NormalizedCricketMatch | null {
  const parsed = SportScoreMatchRawSchema.safeParse(rawInput);
  if (!parsed.success) return null;

  const raw = parsed.data;
  const homeTeam = raw.home?.trim();
  const awayTeam = raw.away?.trim();
  if (!homeTeam || !awayTeam) return null;

  const providerMatchId = extractSlugFromUrl(raw.url, raw.home_slug, raw.away_slug, raw.id);
  if (!providerMatchId) return null;

  const status = mapStatus(raw.status, raw.status_text);
  const totalInningsCount = raw.home_innings.length + raw.away_innings.length;
  const statusTextLower = (raw.status_text ?? '').toLowerCase();
  const awayBatting =
    statusTextLower.includes('(away)') ||
    (raw.away_innings.length > 0 && raw.home_innings.length >= raw.away_innings.length && !statusTextLower.includes('(home)'));

  const activeInnings = awayBatting
    ? raw.away_innings[raw.away_innings.length - 1]
    : raw.home_innings[raw.home_innings.length - 1] ?? raw.away_innings[raw.away_innings.length - 1];

  const innings = Math.min(4, Math.max(1, totalInningsCount || 1));
  const totalRuns = Math.max(0, Math.round(activeInnings?.runs ?? 0));
  const wickets = Math.min(10, Math.max(0, Math.round(activeInnings?.wickets ?? 0)));
  const { overs, legalBalls } = parseOversToLegalBalls(activeInnings?.overs);
  const currentRunRate = legalBalls > 0 ? Number(((totalRuns * 6) / legalBalls).toFixed(2)) : 0;

  return NormalizedCricketMatchSchema.parse({
    providerName: 'sportscore',
    providerMatchId,
    internalMatchId: buildRealMatchId('sportscore', providerMatchId),
    name: `${homeTeam} vs ${awayTeam}`,
    format: inferFormat(raw.competition),
    status,
    competition: raw.competition?.trim() || null,
    homeTeam,
    awayTeam,
    innings,
    totalRuns,
    wickets,
    legalBalls,
    overs,
    currentRunRate,
    target: null,
    striker: 'Unavailable',
    nonStriker: 'Unavailable',
    currentBowler: 'Unavailable',
    hasBallByBall: false,
    attributionText,
    attributionUrl,
    startTime: raw.time ?? null,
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
    const raw = await this.fetchJson('/cricket/live/');
    const list = SportScoreListResponseSchema.safeParse(raw);
    if (!list.success) return [];
    return list.data.matches
      .map((item) => normalizeSportScoreMatch(item, this.attributionText, this.attributionUrl))
      .filter((m): m is NormalizedCricketMatch => m !== null);
  }

  async getFixtures(date?: string): Promise<NormalizedCricketMatch[]> {
    const targetDate = date || new Date().toISOString().slice(0, 10);
    const raw = await this.fetchJson(`/fixtures/?sport=cricket&date=${encodeURIComponent(targetDate)}`);
    const list = SportScoreListResponseSchema.safeParse(raw);
    if (!list.success) return [];
    return list.data.matches
      .map((item) => normalizeSportScoreMatch(item, this.attributionText, this.attributionUrl))
      .filter((m): m is NormalizedCricketMatch => m !== null);
  }

  async getMatchDetails(providerMatchId: string): Promise<NormalizedCricketMatch | null> {
    const raw = await this.fetchJson(`/match/?sport=cricket&slug=${encodeURIComponent(providerMatchId)}`);
    const parsed = SportScoreDetailResponseSchema.safeParse(raw);
    if (!parsed.success || !parsed.data.match) return null;
    return normalizeSportScoreMatch(parsed.data.match, this.attributionText, this.attributionUrl);
  }

  async getScorecard(
    providerMatchId: string
  ): Promise<{ match: NormalizedCricketMatch; innings: unknown[] } | null> {
    const raw = await this.fetchJson(`/match/?sport=cricket&slug=${encodeURIComponent(providerMatchId)}`);
    const parsed = SportScoreDetailResponseSchema.safeParse(raw);
    if (!parsed.success || !parsed.data.match) return null;
    const match = normalizeSportScoreMatch(parsed.data.match, this.attributionText, this.attributionUrl);
    if (!match) return null;
    return { match, innings: parsed.data.match.scorecard?.innings ?? [] };
  }

  async getBallByBall(_providerMatchId: string): Promise<{ supported: boolean; deliveries: NormalizedDelivery[] }> {
    // Verified on live /match/?sport=cricket&slug=...: SportScore provides snapshot/innings totals without delivery IDs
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
