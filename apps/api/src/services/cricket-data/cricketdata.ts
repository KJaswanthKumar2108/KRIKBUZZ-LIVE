import { env } from '../../config/env.js';
import type {
  CricketDataProvider,
  NormalizedCricketMatch,
  NormalizedDelivery,
  ProviderHealthStatus,
} from './types.js';

/**
 * Optional secondary CricketData.org adapter.
 * Disabled unless CRICKETDATA_API_KEY is explicitly configured and selected,
 * protecting the strict 100 hits/day free quota.
 */
export class CricketDataOrgProvider implements CricketDataProvider {
  readonly name = 'cricketdata' as const;
  readonly attributionText = 'Powered by CricketData.org';
  readonly attributionUrl = 'https://cricketdata.org/';

  isConfigured(): boolean {
    return Boolean(env.CRICKETDATA_API_KEY && env.CRICKETDATA_API_KEY.trim().length > 0);
  }

  async getLiveMatches(): Promise<NormalizedCricketMatch[]> {
    return [];
  }

  async getFixtures(_date?: string): Promise<NormalizedCricketMatch[]> {
    return [];
  }

  async getMatchDetails(_providerMatchId: string): Promise<NormalizedCricketMatch | null> {
    return null;
  }

  async getScorecard(
    _providerMatchId: string
  ): Promise<{ match: NormalizedCricketMatch; innings: unknown[] } | null> {
    return null;
  }

  async getBallByBall(_providerMatchId: string): Promise<{ supported: boolean; deliveries: NormalizedDelivery[] }> {
    return { supported: false, deliveries: [] };
  }

  getProviderHealth(): ProviderHealthStatus {
    return {
      provider: this.name,
      configured: this.isConfigured(),
      healthy: this.isConfigured(),
      lastSuccessAt: null,
      lastError: this.isConfigured() ? null : 'CRICKETDATA_API_KEY not configured',
      consecutiveFailures: 0,
      rateLimitedUntil: null,
    };
  }
}
