import { describe, expect, it, vi } from 'vitest';
import type { InningsState } from '@krikbuzz/cricket-engine';
import { generateInningsSummary } from '../../apps/api/src/workers/innings-summary.js';

function makeInningsState(overrides: Partial<InningsState> = {}): InningsState {
  return {
    innings: 1,
    battingTeam: 'Mumbai Mavericks',
    bowlingTeam: 'Bengaluru Blasters',
    totalRuns: 174,
    wickets: 5,
    legalBalls: 120,
    striker: 'Arjun Mehta',
    nonStriker: 'Rohan Verma',
    currentBowler: 'Anirudh Acharya',
    partnership: { runs: 42, balls: 24, batter1: 'Arjun Mehta', batter2: 'Rohan Verma' },
    batters: {
      'Arjun Mehta': { name: 'Arjun Mehta', runs: 68, balls: 42, fours: 6, sixes: 3, isOut: false },
      'Rohan Verma': { name: 'Rohan Verma', runs: 44, balls: 31, fours: 4, sixes: 1, isOut: false },
    },
    bowlers: {
      'Anirudh Acharya': { name: 'Anirudh Acharya', legalBalls: 24, runsConceded: 28, wickets: 3, wides: 1, noBalls: 0 },
    },
    ...overrides,
  };
}

describe('G2: AI Innings Summary Worker', () => {
  it('persists source="llm" when Groq returns a valid grounded summary', async () => {
    const persisted: Array<Record<string, unknown>> = [];
    await generateInningsSummary('demo', makeInningsState(), {
      isConfigured: () => true,
      groqCaller: async () => ({
        ok: true,
        content: 'Mumbai Mavericks posted 174/5 in 20.0 overs, led by Arjun Mehta (68) while Anirudh Acharya claimed 3/28.',
        durationMs: 210,
      }),
      persistSummary: async (row) => {
        persisted.push(row);
      },
    });

    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.source).toBe('llm');
    expect(persisted[0]?.summaryText).toContain('174/5');
    expect(persisted[0]?.totalRuns).toBe(174);
    expect(persisted[0]?.wickets).toBe(5);
    expect(persisted[0]?.overs).toBe('20.0');
  });

  it('uses deterministic source="fallback" with grounded stats when Groq is unconfigured', async () => {
    const persisted: Array<Record<string, unknown>> = [];
    const groqSpy = vi.fn();

    await generateInningsSummary('demo', makeInningsState(), {
      isConfigured: () => false,
      groqCaller: groqSpy,
      persistSummary: async (row) => {
        persisted.push(row);
      },
    });

    expect(groqSpy).not.toHaveBeenCalled();
    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.source).toBe('fallback');
    expect(String(persisted[0]?.summaryText)).toContain('Mumbai Mavericks posted 174/5 in 20.0 overs.');
    expect(String(persisted[0]?.summaryText)).toContain('Arjun Mehta with 68 runs');
    expect(String(persisted[0]?.summaryText)).toContain('Anirudh Acharya with 3/28');
  });

  it('falls back to source="fallback" when Groq times out or returns empty content', async () => {
    const persisted: Array<Record<string, unknown>> = [];

    await generateInningsSummary('demo', makeInningsState(), {
      isConfigured: () => true,
      groqCaller: async () => ({
        ok: false,
        content: null,
        durationMs: 6000,
        error: 'The operation was aborted due to timeout',
      }),
      persistSummary: async (row) => {
        persisted.push(row);
      },
    });

    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.source).toBe('fallback');
    expect(String(persisted[0]?.summaryText)).toContain('174/5');
  });
});
