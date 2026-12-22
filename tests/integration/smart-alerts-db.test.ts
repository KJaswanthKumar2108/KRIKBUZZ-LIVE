import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { applyDelivery, createInitialMatchState } from '../../packages/cricket-engine/src/index.js';
import { db, pool } from '../../apps/api/src/database/client.js';
import { runMigrations } from '../../apps/api/src/database/migrate.js';
import { ensureDemoMatchAndAdmin } from '../../apps/api/src/database/seed.js';
import {
  matchAlertSubscriptions,
  notificationPreferences,
  pushSubscriptions,
  users,
} from '../../apps/api/src/database/schema.js';
import { dispatchAlertsForDelivery } from '../../apps/api/src/modules/alerts/push-service.js';

describe('Smart Match Alerts — DB & Push Dispatch Integration', () => {
  let userId = '';
  let expiredEndpoint = '';
  let activeEndpoint = '';

  beforeAll(async () => {
    await runMigrations();
    await ensureDemoMatchAndAdmin();

    const email = `alerts-int-${Date.now()}@example.com`;
    const [u] = await db
      .insert(users)
      .values({ name: 'Alerts Tester', email, passwordHash: 'hash', role: 'fan' })
      .returning({ id: users.id });
    userId = u.id;

    await db.insert(notificationPreferences).values({
      userId,
      enabled: true,
      wickets: true,
      sixes: false, // Disabled category check
      fours: false,
      milestones: true,
      overs: false,
      inningsBreaks: true,
      matchResults: true,
    });

    await db.insert(matchAlertSubscriptions).values({ userId, matchId: 'demo' });

    expiredEndpoint = `https://push.example/expired-${Date.now()}`;
    activeEndpoint = `https://push.example/active-${Date.now()}`;

    await db.insert(pushSubscriptions).values([
      { userId, endpoint: expiredEndpoint, p256dh: 'key1', auth: 'auth1' },
      { userId, endpoint: activeEndpoint, p256dh: 'key2', auth: 'auth2' },
    ]);
  });

  afterAll(async () => {
    if (userId) {
      await db.delete(users).where(eq(users.id, userId));
    }
    await pool.end();
  });

  it('suppresses duplicate events, skips disabled categories, and removes 410 expired subscriptions', async () => {
    const seqBase = Math.floor(Date.now() / 1000) + 500000;
    const state0 = createInitialMatchState('demo', seqBase, 20);

    // 1. Six (disabled in user's prefs) -> sentCount 0
    const sixRes = applyDelivery(state0, {
      runsBat: 6,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    const sentEndpoints: string[] = [];
    const sixDispatch = await dispatchAlertsForDelivery(state0, sixRes, async (sub) => {
      sentEndpoints.push(sub.endpoint);
    });
    expect(sixDispatch.processed).toBe(1);
    expect(sixDispatch.sent).toBe(0);

    // 2. Wicket (enabled) -> activeEndpoint succeeds, expiredEndpoint throws 410 and gets removed
    const wicketRes = applyDelivery(sixRes.nextState, {
      runsBat: 0,
      extras: 0,
      extraType: 'none',
      wicket: true,
      wicketType: 'bowled',
    });
    const wicketDispatch = await dispatchAlertsForDelivery(sixRes.nextState, wicketRes, async (sub) => {
      if (sub.endpoint === expiredEndpoint) {
        const err = new Error('Gone') as Error & { statusCode: number };
        err.statusCode = 410;
        throw err;
      }
      sentEndpoints.push(sub.endpoint);
    });
    expect(wicketDispatch.sent).toBe(1);
    expect(wicketDispatch.failed).toBe(1);
    expect(sentEndpoints).toEqual([activeEndpoint]);

    // Verify expired subscription was deleted from DB
    const remainingSubs = await db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId));
    expect(remainingSubs.map((s) => s.endpoint)).toEqual([activeEndpoint]);

    // 3. Replaying the exact same wicket event must be suppressed by alert_deliveries unique constraint
    const replayDispatch = await dispatchAlertsForDelivery(sixRes.nextState, wicketRes, async () => {
      throw new Error('Should not be called on duplicate replay');
    });
    expect(replayDispatch.processed).toBe(0);
    expect(replayDispatch.sent).toBe(0);
  });
});
