import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from '../../apps/api/src/database/client.js';
import { runMigrations } from '../../apps/api/src/database/migrate.js';
import { ensureDemoMatchAndAdmin } from '../../apps/api/src/database/seed.js';
import { commitDelivery } from '../../apps/api/src/simulator/demo-simulator.js';
import {
  askMatchCompanion,
  buildCompanionContext,
  generateCompanionSummary,
} from '../../apps/api/src/modules/ai/companion.js';

describe('AI Match Companion — Grounded Integration Tests', () => {
  beforeAll(async () => {
    await runMigrations();
    await ensureDemoMatchAndAdmin();
    await commitDelivery('demo', {
      runsBat: 4,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
  });

  afterAll(async () => {
    await pool.end();
  });

  it('builds live context from DB and returns grounded structured answer when provider succeeds', async () => {
    const ctx = await buildCompanionContext('demo');
    expect(ctx).not.toBeNull();
    expect(ctx!.recentDeliveries.length).toBeGreaterThan(0);

    const res = await askMatchCompanion(
      'demo',
      'Why is the batting team building momentum?',
      [],
      async () => ({
        ok: true,
        durationMs: 42,
        content: JSON.stringify({
          explanation: 'The batting side scored a boundary on the latest delivery.',
          supportingFacts: [`Score: ${ctx!.totalRuns}/${ctx!.wickets}`],
          recentEvents: ['Four scored in the recent over'],
          outlook: 'Sustaining boundary frequency will keep pressure on the bowlers.',
        }),
      }),
      true
    );

    expect(res.statusCode).toBe(200);
    expect((res.body as { provenance: string }).provenance).toBe('verified_match_data');
    expect((res.body as { isAiGenerated: boolean }).isAiGenerated).toBe(true);
  });

  it('returns 503 provider_unavailable without fabricating on provider timeout/error', async () => {
    const failAsk = await askMatchCompanion(
      'demo',
      'Why is this team under pressure?',
      [],
      async () => ({ ok: false, content: null, durationMs: 6500, error: 'Timeout' }),
      true
    );
    expect(failAsk.statusCode).toBe(503);
    expect((failAsk.body as { provenance: string }).provenance).toBe('provider_unavailable');

    const failSummary = await generateCompanionSummary(
      'demo',
      async () => ({ ok: false, content: null, durationMs: 6500, error: 'Timeout' }),
      true
    );
    expect(failSummary.statusCode).toBe(503);
  });
});
