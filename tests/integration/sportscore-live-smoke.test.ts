import { describe, expect, it } from 'vitest';
import { SportScoreProvider } from '../../apps/api/src/services/cricket-data/sportscore.js';

const runLiveSportScore = process.env.SPORTSCORE_LIVE_SMOKE === '1';

describe.skipIf(!runLiveSportScore)('Opt-In Live SportScore Smoke Test (SPORTSCORE_LIVE_SMOKE=1)', () => {
  it('fetches and normalizes live cricket matches and fixtures from SportScore v1', async () => {
    const provider = new SportScoreProvider();
    const live = await provider.getLiveMatches();
    const fixtures = await provider.getFixtures();

    expect(Array.isArray(live)).toBe(true);
    expect(Array.isArray(fixtures)).toBe(true);
    expect(provider.getProviderHealth().healthy).toBe(true);

    const sample = live[0] ?? fixtures[0];
    if (sample) {
      expect(sample.providerName).toBe('sportscore');
      expect(sample.attributionText).toBe('Powered by SportScore');
      expect(sample.internalMatchId.startsWith('real:sportscore:')).toBe(true);
      const detail = await provider.getMatchDetails(sample.providerMatchId);
      expect(detail?.providerMatchId).toBe(sample.providerMatchId);
    }
  }, 30000);
});
