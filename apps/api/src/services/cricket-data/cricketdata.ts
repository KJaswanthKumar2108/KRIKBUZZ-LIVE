import type {
  CricketDataProvider,
  NormalizedCricketMatch,
  NormalizedDelivery,
  ProviderHealthStatus,
} from './types.js';

/**
 * CricketData.org secondary adapter placeholder.
 * Explicitly marked unavailable so it is never treated as an active fallback
 * until full HTTP integration and quota accounting are implemented.
 */
export class CricketDataOrgProvider implements CricketDataProvider {
  readonly name = 'cricketdata' as const;
  readonly attributionText = 'Powered by CricketData.org';
  readonly attributionUrl = 'https://cricketdata.org/';

  isConfigured(): boolean {
    return false;
  }

  async getLiveMatches(): Promise<NormalizedCricketMatch[]> {
    throw new Error('CricketDataOrgProvider is unavailable (not implemented)');
  }

  async getFixtures(_date?: string): Promise<NormalizedCricketMatch[]> {
    throw new Error('CricketDataOrgProvider is unavailable (not implemented)');
  }

  async getMatchDetails(_providerMatchId: string): Promise<NormalizedCricketMatch | null> {
    throw new Error('CricketDataOrgProvider is unavailable (not implemented)');
  }

  async getScorecard(
    _providerMatchId: string
  ): Promise<{ match: NormalizedCricketMatch; innings: unknown[] } | null> {
    throw new Error('CricketDataOrgProvider is unavailable (not implemented)');
  }

  async getBallByBall(_providerMatchId: string): Promise<{ supported: boolean; deliveries: NormalizedDelivery[] }> {
    return { supported: false, deliveries: [] };
  }

  getProviderHealth(): ProviderHealthStatus {
    return {
      provider: this.name,
      configured: false,
      healthy: false,
      lastSuccessAt: null,
      lastError: 'CricketDataOrgProvider is explicitly unavailable; use SportScore',
      consecutiveFailures: 0,
      rateLimitedUntil: null,
    };
  }
}
