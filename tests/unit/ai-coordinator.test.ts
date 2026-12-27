import { describe, expect, it, vi } from 'vitest';
import type { Redis } from 'ioredis';
import { AiCoordinator, estimateRequestTokens } from '../../apps/api/src/services/ai-coordinator.js';
import {
  buildFallbackCommentary,
  classifyCommentaryImportance,
  type CommentaryTask,
} from '../../apps/api/src/workers/commentary.js';

function makeTask(overrides: Partial<CommentaryTask> = {}): CommentaryTask {
  return {
    matchId: 'demo',
    seq: 101,
    innings: 1,
    overNumber: 4,
    ballInOver: 2,
    batter: 'Arjun Mehta',
    bowler: 'Anirudh Acharya',
    runsBat: 1,
    extras: 0,
    totalRuns: 1,
    extraType: 'none',
    isLegal: true,
    isWicket: false,
    wicketType: 'none',
    dismissedPlayer: null,
    ...overrides,
  };
}

describe('AI Coordinator, Circuit Breaker & Selective Commentary', () => {
  it('classifies routine balls separately from wickets, boundaries, milestones, and over completions', () => {
    expect(classifyCommentaryImportance(makeTask({ runsBat: 0 }))).toBe('routine');
    expect(classifyCommentaryImportance(makeTask({ runsBat: 1 }))).toBe('routine');
    expect(classifyCommentaryImportance(makeTask({ runsBat: 2 }))).toBe('routine');
    expect(classifyCommentaryImportance(makeTask({ runsBat: 4 }))).toBe('important');
    expect(classifyCommentaryImportance(makeTask({ runsBat: 6 }))).toBe('important');
    expect(classifyCommentaryImportance(makeTask({ isWicket: true, wicketType: 'bowled' }))).toBe('important');
    expect(classifyCommentaryImportance(makeTask({ isMilestone: true, batterRuns: 50 }))).toBe('important');
    expect(classifyCommentaryImportance(makeTask({ ballInOver: 6, isLegal: true }))).toBe('important');
    expect(classifyCommentaryImportance(makeTask({ ballInOver: 6, isLegal: false }))).toBe('routine');
  });

  it('produces grounded deterministic fallback commentary with match context', () => {
    const text = buildFallbackCommentary(
      makeTask({
        isMilestone: true,
        batterRuns: 52,
        totalRunsSnapshot: 112,
        wicketsSnapshot: 2,
        oversSnapshot: '12.4',
        requiredRunRate: 8.5,
      })
    );
    expect(text).toContain('Arjun Mehta reaches a fine 50 (52)');
    expect(text).toContain('112/2');
    expect(text).toContain('RRR 8.50');
  });

  it('prioritizes user requests ahead of background commentary and enforces queue limits', async () => {
    const coordinator = new AiCoordinator(
      () => null,
      () => ({
        minCommentaryIntervalMs: 0,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 30000,
        maxQueueSize: 2,
        maxQueueWaitMs: 3000,
        maxConcurrent: 1,
      })
    );

    const order: string[] = [];
    let releaseBlocker!: () => void;
    const blocker = new Promise<void>((r) => {
      releaseBlocker = r;
    });

    // Occupy the single concurrent slot
    const p0 = coordinator.execute({ priority: 2, operationType: 'commentary' }, async () => {
      order.push('blocker');
      await blocker;
    });
    await Promise.resolve();

    // Fill both queue slots with routine priority 3 tasks
    const pLow1 = coordinator.execute({ priority: 3, operationType: 'commentary' }, async () => {
      order.push('routine-1');
    });
    const pLow2 = coordinator.execute({ priority: 3, operationType: 'commentary' }, async () => {
      order.push('routine-2');
    });

    // Priority 1 user request must evict a routine item and run next
    const pUser = coordinator.execute({ priority: 1, operationType: 'companion' }, async () => {
      order.push('user-priority-1');
    });

    releaseBlocker();
    const [r0, rLow1, rLow2, rUser] = await Promise.all([p0, pLow1, pLow2, pUser]);

    expect(r0.executed).toBe(true);
    expect(rUser.executed).toBe(true);
    expect([rLow1.executed, rLow2.executed].filter(Boolean)).toHaveLength(1);
    expect(order[0]).toBe('blocker');
    expect(order[1]).toBe('user-priority-1');
  });

  it('suppresses duplicate commentary keys', async () => {
    const coordinator = new AiCoordinator(
      () => null,
      () => ({
        minCommentaryIntervalMs: 0,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 30000,
        maxQueueSize: 5,
        maxQueueWaitMs: 2000,
        maxConcurrent: 1,
      })
    );

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });

    const first = coordinator.execute(
      { priority: 2, operationType: 'commentary', dedupeKey: 'commentary:demo:55' },
      async () => {
        await gate;
        return 'ok';
      }
    );
    const duplicate = await coordinator.execute(
      { priority: 2, operationType: 'commentary', dedupeKey: 'commentary:demo:55' },
      async () => 'should-not-run'
    );

    expect(duplicate.executed).toBe(false);
    expect(duplicate.skippedReason).toBe('duplicate');

    release();
    const firstRes = await first;
    expect(firstRes.executed).toBe(true);
  });

  it('opens circuit breaker on 429, blocks background commentary, allows controlled user probe, and recovers', async () => {
    const coordinator = new AiCoordinator(
      () => null,
      () => ({
        minCommentaryIntervalMs: 0,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 60000,
        maxQueueSize: 5,
        maxQueueWaitMs: 2000,
        maxConcurrent: 2,
      })
    );

    await coordinator.recordFailure(429, 5000);
    expect(coordinator.getDiagnostics().circuitOpen).toBe(true);

    const bgAttempt = await coordinator.execute(
      { priority: 2, operationType: 'commentary' },
      async () => 'nope'
    );
    expect(bgAttempt.executed).toBe(false);
    expect(bgAttempt.skippedReason).toBe('circuit_open');

    // Controlled user recovery probe is permitted
    const userProbe = await coordinator.execute(
      { priority: 1, operationType: 'companion' },
      async () => 'recovered'
    );
    expect(userProbe.executed).toBe(true);
    expect(userProbe.result).toBe('recovered');

    await coordinator.recordSuccess();
    expect(coordinator.getDiagnostics().circuitOpen).toBe(false);

    const bgAfterRecovery = await coordinator.execute(
      { priority: 2, operationType: 'commentary' },
      async () => 'live-again'
    );
    expect(bgAfterRecovery.executed).toBe(true);
  });

  it('falls back safely to local coordination when Redis throws errors', async () => {
    const brokenRedis = {
      get: vi.fn().mockRejectedValue(new Error('Redis down')),
      set: vi.fn().mockRejectedValue(new Error('Redis down')),
      del: vi.fn().mockRejectedValue(new Error('Redis down')),
      eval: vi.fn().mockRejectedValue(new Error('Redis down')),
    } as unknown as Redis;

    const coordinator = new AiCoordinator(
      () => brokenRedis,
      () => ({
        minCommentaryIntervalMs: 10000,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 30000,
        maxQueueSize: 5,
        maxQueueWaitMs: 2000,
        maxConcurrent: 2,
      })
    );

    const first = await coordinator.execute(
      { priority: 2, operationType: 'commentary' },
      async () => 'ok'
    );
    const second = await coordinator.execute(
      { priority: 2, operationType: 'commentary' },
      async () => 'throttled-locally'
    );

    expect(first.executed).toBe(true);
    expect(second.executed).toBe(false);
    expect(second.skippedReason).toBe('interval_throttled');
    expect(coordinator.getDiagnostics().stats.redisErrors).toBeGreaterThan(0);
    expect(coordinator.getDiagnostics().enforcementMode).toBe('local_fallback');
  });

  it('enforces 6 RPM global budget, reserves 3 RPM for Priority 1, and expires old entries', async () => {
    const coordinator = new AiCoordinator(
      () => null,
      () => ({
        minCommentaryIntervalMs: 0,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 30000,
        maxQueueSize: 12,
        maxQueueWaitMs: 2000,
        maxConcurrent: 4,
        limiterWindowMs: 120,
        globalRpmBudget: 6,
        p1RpmReservation: 3,
        globalTpmBudget: 6000,
        p1TpmReservation: 3000,
      })
    );

    // Priority 2 may use up to 3 unreserved slots (6 - 3 = 3)
    for (let i = 0; i < 3; i++) {
      const r = await coordinator.execute(
        { priority: 2, operationType: 'innings_summary', estimatedTokens: 200 },
        async () => 'ok'
      );
      expect(r.executed).toBe(true);
    }

    // 4th Priority 2 must be rejected so Priority 1's 3 reserved slots stay protected
    const p2Blocked = await coordinator.execute(
      { priority: 2, operationType: 'innings_summary', estimatedTokens: 200 },
      async () => 'blocked'
    );
    expect(p2Blocked.executed).toBe(false);
    expect(p2Blocked.skippedReason).toBe('rpm_limit');

    // Priority 1 can still use all 3 reserved slots
    for (let i = 0; i < 3; i++) {
      const r1 = await coordinator.execute(
        { priority: 1, operationType: 'companion', estimatedTokens: 200 },
        async () => 'p1-ok'
      );
      expect(r1.executed).toBe(true);
    }

    // 7th overall request (even Priority 1) is rejected at global 6 RPM cap
    const p1OverCap = await coordinator.execute(
      { priority: 1, operationType: 'companion', estimatedTokens: 200 },
      async () => 'over-cap'
    );
    expect(p1OverCap.executed).toBe(false);
    expect(p1OverCap.skippedReason).toBe('rpm_limit');

    // Wait for rolling window expiry and confirm capacity releases
    await new Promise((r) => setTimeout(r, 150));
    const afterExpiry = await coordinator.execute(
      { priority: 1, operationType: 'companion', estimatedTokens: 200 },
      async () => 'released'
    );
    expect(afterExpiry.executed).toBe(true);
  });

  it('enforces TPM reservation, rejects oversized lower-priority requests, and reconciles actual usage', async () => {
    const est = estimateRequestTokens('System prompt', 'User prompt', 500, 1.2);
    expect(est).toBeGreaterThan(500);

    const coordinator = new AiCoordinator(
      () => null,
      () => ({
        minCommentaryIntervalMs: 0,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 30000,
        maxQueueSize: 12,
        maxQueueWaitMs: 2000,
        maxConcurrent: 4,
        limiterWindowMs: 60000,
        globalRpmBudget: 6,
        p1RpmReservation: 3,
        globalTpmBudget: 6000,
        p1TpmReservation: 3000,
      })
    );

    // Oversized Priority 2 request (> 3000 unreserved TPM) is rejected
    const oversizedP2 = await coordinator.execute(
      { priority: 2, operationType: 'innings_summary', estimatedTokens: 3200 },
      async () => 'too-big'
    );
    expect(oversizedP2.executed).toBe(false);
    expect(oversizedP2.skippedReason).toBe('tpm_limit');

    // Priority 2 reserves 2600 tokens, then reconciles down to 800 actual tokens
    const p2Ok = await coordinator.execute(
      { priority: 2, operationType: 'innings_summary', estimatedTokens: 2600 },
      async (ctx) => {
        await coordinator.reconcileUsage(ctx.requestId, 800);
        return 'done';
      }
    );
    expect(p2Ok.executed).toBe(true);

    // Because usage reconciled to 800, another 2000-token Priority 2 fits within 3000 unreserved TPM
    const p2AfterReconcile = await coordinator.execute(
      { priority: 2, operationType: 'innings_summary', estimatedTokens: 2000 },
      async () => 'fits'
    );
    expect(p2AfterReconcile.executed).toBe(true);

    // Priority 1 still has its 3000 reserved TPM protected
    const p1Ok = await coordinator.execute(
      { priority: 1, operationType: 'companion', estimatedTokens: 3000 },
      async () => 'p1-fits'
    );
    expect(p1Ok.executed).toBe(true);
  });
});
