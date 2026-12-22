import { describe, it, expect } from 'vitest';
import {
  applyDelivery,
  createInitialMatchState,
} from '../../packages/cricket-engine/src/index.js';
import { detectMatchAlerts } from '../../apps/api/src/modules/alerts/detector.js';
import {
  parsePushPayload,
  resolveNotificationTargetUrl,
} from '../../apps/web/src/lib/pushHelpers.js';
import {
  PushSubscriptionInputSchema,
  UpdateNotificationPreferencesSchema,
} from '../../packages/shared/src/index.js';

describe('Smart Match Alerts — Event Detection', () => {
  it('detects wickets, sixes, and fours from actual bat runs (ignoring extras)', () => {
    const state0 = createInitialMatchState('demo', 0, 20);

    // Wide with 5 total extras (should NOT trigger a four or six!)
    const wideRes = applyDelivery(state0, {
      runsBat: 0,
      extras: 5,
      extraType: 'wide',
      wicket: false,
      wicketType: 'none',
    });
    expect(detectMatchAlerts(state0, wideRes)).toEqual([]);

    // Six off the bat
    const sixRes = applyDelivery(wideRes.nextState, {
      runsBat: 6,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    const sixAlerts = detectMatchAlerts(wideRes.nextState, sixRes);
    expect(sixAlerts.map((a) => a.eventType)).toEqual(['six']);
    expect(sixAlerts[0].payload.body).toContain('for 6');

    // Four off the bat
    const fourRes = applyDelivery(sixRes.nextState, {
      runsBat: 4,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    const fourAlerts = detectMatchAlerts(sixRes.nextState, fourRes);
    expect(fourAlerts.map((a) => a.eventType)).toEqual(['four']);

    // Wicket
    const wicketRes = applyDelivery(fourRes.nextState, {
      runsBat: 0,
      extras: 0,
      extraType: 'none',
      wicket: true,
      wicketType: 'bowled',
    });
    const wicketAlerts = detectMatchAlerts(fourRes.nextState, wicketRes);
    expect(wicketAlerts.map((a) => a.eventType)).toEqual(['wicket']);
    expect(wicketAlerts[0].payload.title).toContain('WICKET');
  });

  it('triggers fifty and hundred milestones exactly once per batter', () => {
    let state = createInitialMatchState('demo', 0, 20);
    const striker = state.innings1.striker;
    state.innings1.batters[striker].runs = 48;

    // Crosses 50 (48 -> 52)
    const hit50 = applyDelivery(state, {
      runsBat: 4,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    const alerts50 = detectMatchAlerts(state, hit50);
    expect(alerts50.map((a) => a.eventType)).toEqual(['four', 'fifty']);

    // Next ball 52 -> 54 must NOT re-trigger fifty
    const after50 = applyDelivery(hit50.nextState, {
      runsBat: 2,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    expect(detectMatchAlerts(hit50.nextState, after50)).toEqual([]);

    // Crosses 100 (96 -> 102)
    const pre100 = after50.nextState;
    pre100.innings1.batters[pre100.innings1.striker].runs = 96;
    const hit100 = applyDelivery(pre100, {
      runsBat: 6,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    const alerts100 = detectMatchAlerts(pre100, hit100);
    expect(alerts100.map((a) => a.eventType)).toEqual(['six', 'hundred']);
  });

  it('triggers over_complete only on 6th legal ball, and detects innings_break and match_complete', () => {
    let state = createInitialMatchState('demo', 0, 1); // 1-over match
    for (let i = 0; i < 5; i++) {
      state = applyDelivery(state, {
        runsBat: 1,
        extras: 0,
        extraType: 'none',
        wicket: false,
        wicketType: 'none',
      }).nextState;
    }

    // Illegal 6th delivery (wide) must NOT trigger over_complete
    const illegal = applyDelivery(state, {
      runsBat: 0,
      extras: 1,
      extraType: 'wide',
      wicket: false,
      wicketType: 'none',
    });
    expect(detectMatchAlerts(state, illegal)).toEqual([]);

    // 6th legal ball triggers over_complete + innings_break
    const endInn1 = applyDelivery(illegal.nextState, {
      runsBat: 1,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    const inn1Alerts = detectMatchAlerts(illegal.nextState, endInn1);
    expect(inn1Alerts.map((a) => a.eventType)).toEqual(['over_complete', 'innings_break']);

    // Chase target in innings 2 to trigger match_complete
    const chase = applyDelivery(endInn1.nextState, {
      runsBat: 6,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    const win = applyDelivery(chase.nextState, {
      runsBat: 2,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    const winAlerts = detectMatchAlerts(chase.nextState, win);
    expect(winAlerts.map((a) => a.eventType)).toEqual(['match_complete']);
  });
});

describe('Smart Match Alerts — Validation & Service Worker Helpers', () => {
  it('validates push subscriptions and preference updates', () => {
    expect(
      PushSubscriptionInputSchema.safeParse({
        endpoint: 'not-a-url',
        keys: { p256dh: 'short', auth: 'x' },
      }).success
    ).toBe(false);

    expect(
      PushSubscriptionInputSchema.safeParse({
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
        keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ', auth: 'tBHItJI5svbpez7KI4CCXg' },
      }).success
    ).toBe(true);

    expect(UpdateNotificationPreferencesSchema.safeParse({ wickets: false, fours: true }).success).toBe(
      true
    );
  });

  it('safely parses push payloads and resolves notification click URLs', () => {
    expect(parsePushPayload('not-json')).toBeNull();
    expect(parsePushPayload('{"title":"missing fields"}')).toBeNull();

    const valid = parsePushPayload(
      JSON.stringify({
        eventId: 'demo:inn1:seq1:wicket',
        eventType: 'wicket',
        matchId: 'demo',
        title: 'Krikbuzz Live — WICKET!',
        body: 'Mumbai Mavericks 12/1 (1.2 ov)',
        url: '/match/demo',
        tag: 'demo:inn1:seq1:wicket',
        timestamp: new Date().toISOString(),
      })
    );
    expect(valid?.eventType).toBe('wicket');

    expect(resolveNotificationTargetUrl({ url: '/match/demo' }, 'https://krikbuzz.live')).toBe(
      'https://krikbuzz.live/match/demo'
    );
    // Rejects external open-redirect URLs and falls back to /match/demo
    expect(resolveNotificationTargetUrl({ url: 'https://evil.example' }, 'https://krikbuzz.live')).toBe(
      'https://krikbuzz.live/match/demo'
    );
  });
});
