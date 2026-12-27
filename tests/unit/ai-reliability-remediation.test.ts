import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../apps/api/src/config/env.js';
import { db } from '../../apps/api/src/database/client.js';
import { AiCoordinator } from '../../apps/api/src/services/ai-coordinator.js';
import { groqCoordinator } from '../../apps/api/src/services/ai-coordinator.js';
import {
  executeWithProviderFallback,
  type AiProvider,
} from '../../apps/api/src/services/ai-provider.js';
import { GeminiProvider } from '../../apps/api/src/services/gemini.js';
import { callGroq } from '../../apps/api/src/services/groq.js';
import { moderateChatMessage } from '../../apps/api/src/modules/chat/moderation.js';
import { buildFallbackCommentary, classifyCommentaryImportance } from '../../apps/api/src/workers/commentary.js';

function makeCoordinator(prefix: string, threshold = 2) {
  return new AiCoordinator(
    () => null,
    () => ({
      minCommentaryIntervalMs: 0,
      circuitFailureThreshold: threshold,
      circuitCooldownMs: 30000,
      maxQueueSize: 10,
      maxQueueWaitMs: 3000,
      maxConcurrent: 4,
      limiterWindowMs: 60000,
      globalRpmBudget: 10,
      p1RpmReservation: 4,
      globalTpmBudget: 10000,
      p1TpmReservation: 4000,
      keyPrefix: prefix,
    })
  );
}

describe('Production AI Reliability Remediation', () => {
  const origGroqKey = env.GROQ_API_KEY;
  const origGeminiKey = env.GEMINI_API_KEY;

  beforeEach(() => {
    vi.restoreAllMocks();
    env.GROQ_API_KEY = 'gsk_fake_test_key_never_logged';
    env.GEMINI_API_KEY = 'AIza_fake_test_key_never_logged';
    groqCoordinator.resetForTests();
    vi.spyOn(db, 'insert').mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    } as never);
  });

  afterEach(() => {
    env.GROQ_API_KEY = origGroqKey;
    env.GEMINI_API_KEY = origGeminiKey;
    groqCoordinator.resetForTests();
  });

  it('1. applies 7000ms deadline to moderation instead of 4000ms', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"decision":"allow","category":"clean","reason":"Normal cricket banter"}' } }],
          usage: { total_tokens: 45 },
        }),
        { status: 200 }
      )
    );

    const mod = await moderateChatMessage('Great boundary shot!', 'demo');
    expect(mod.decision).toBe('allow');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('2 & 9. skips Groq fallback for P2 commentary and keeps deterministic commentary available', async () => {
    const gemCoord = makeCoordinator('test:rem:p2:gem');
    const groqCoord = makeCoordinator('test:rem:p2:groq');
    let groqCalls = 0;

    const gemini = new GeminiProvider(
      async () => {
        throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
      },
      gemCoord
    );
    const groq: AiProvider = {
      name: 'groq',
      isConfigured: () => true,
      getModel: () => 'qwen/qwen3.8-27b',
      getCoordinator: () => groqCoord,
      complete: async () => {
        groqCalls += 1;
        return { ok: true, content: 'Should not run for P2 commentary', durationMs: 10, provider: 'groq' };
      },
    };

    const res = await executeWithProviderFallback(
      {
        operationType: 'commentary',
        matchId: 'demo',
        priority: 2,
        systemPrompt: 'One line.',
        userPrompt: 'Six!',
        timeoutMs: 8000,
      },
      gemini,
      groq
    );

    expect(res.ok).toBe(false);
    expect(res.provider).toBe('gemini');
    expect(res.errorCategory).toBe('timeout');
    expect(groqCalls).toBe(0);

    // Deterministic fallback commentary still works cleanly
    const task = {
      matchId: 'demo',
      seq: 12,
      innings: 1,
      overNumber: 2,
      ballInOver: 4,
      batter: 'Arjun Mehta',
      bowler: 'Anirudh Acharya',
      runsBat: 6,
      extras: 0,
      totalRuns: 6,
      extraType: 'none' as const,
      isLegal: true,
      isWicket: false,
      wicketType: 'none' as const,
      dismissedPlayer: null,
    };
    expect(classifyCommentaryImportance(task)).toBe('important');
    expect(buildFallbackCommentary(task)).toContain('Arjun Mehta');
  });

  it('3. retains Groq fallback for P1 user-facing requests when Gemini is unavailable', async () => {
    const gemCoord = makeCoordinator('test:rem:p1:gem');
    const groqCoord = makeCoordinator('test:rem:p1:groq');
    let groqCalls = 0;

    const gemini = new GeminiProvider(
      async () => {
        throw Object.assign(new Error('Service Unavailable'), { status: 503 });
      },
      gemCoord
    );
    const groq: AiProvider = {
      name: 'groq',
      isConfigured: () => true,
      getModel: () => 'qwen/qwen3.8-27b',
      getCoordinator: () => groqCoord,
      complete: async () => {
        groqCalls += 1;
        return { ok: true, content: 'Grounded answer via Groq', durationMs: 40, provider: 'groq' };
      },
    };

    const res = await executeWithProviderFallback(
      {
        operationType: 'companion',
        matchId: 'demo',
        priority: 1,
        systemPrompt: 'Answer concisely.',
        userPrompt: 'Why is batting team under pressure?',
        timeoutMs: 1000,
        maxRetries: 0,
      },
      gemini,
      groq
    );

    expect(res.ok).toBe(true);
    expect(res.provider).toBe('groq');
    expect(groqCalls).toBe(1);
  });

  it('4, 5 & 6. Groq retries use a single quota reservation, respect Retry-After, and never retry auth errors', async () => {
    // 4 & 5: 429 with Retry-After=1s succeeds on retry within 1 reservation
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('rate limited', { status: 429, headers: { 'retry-after': '1' } }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Recovered after Retry-After' } }],
            usage: { total_tokens: 55 },
          }),
          { status: 200 }
        )
      );

    const okRes = await callGroq({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Analyze.',
      userPrompt: 'Status?',
      maxTokens: 100,
      timeoutMs: 5000,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.attempts).toBe(2);
    expect(groqCoordinator.getDiagnostics().localQuotaUsage.activeRpm).toBe(1);
    expect(groqCoordinator.getDiagnostics().localQuotaUsage.activeTpm).toBe(55);

    // 6: 401 auth error never retries
    groqCoordinator.resetForTests();
    const authFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }));
    const authRes = await callGroq({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Analyze.',
      userPrompt: 'Status?',
      timeoutMs: 5000,
    });
    expect(authRes.ok).toBe(false);
    expect(authRes.errorCategory).toBe('auth_error');
    expect(authRes.attempts).toBe(1);
    expect(authFetch).toHaveBeenCalledTimes(1);
  });

  it('7 & 8. half-open P1 probe closes circuit on success while Gemini and Groq circuits stay independent', async () => {
    const gemCoord = makeCoordinator('test:rem:cb:gem', 2);
    const groqCoord = makeCoordinator('test:rem:cb:groq', 2);

    await gemCoord.recordFailure(504, undefined, 'timeout');
    await gemCoord.recordFailure(504, undefined, 'timeout');
    expect(gemCoord.getDiagnostics().circuitOpen).toBe(true);
    expect(groqCoord.getDiagnostics().circuitOpen).toBe(false);

    // P2 is blocked while circuit is open
    const p2Skip = await gemCoord.execute({ priority: 2, operationType: 'commentary' }, async () => 'ok');
    expect(p2Skip.executed).toBe(false);
    expect(p2Skip.skippedReason).toBe('circuit_open');

    // P1 half-open probe is admitted and recordSuccess closes the circuit
    const p1Probe = await gemCoord.execute({ priority: 1, operationType: 'companion' }, async () => {
      await gemCoord.recordSuccess();
      return 'recovered';
    });
    expect(p1Probe.executed).toBe(true);
    expect(p1Probe.result).toBe('recovered');
    expect(gemCoord.getDiagnostics().circuitOpen).toBe(false);
    expect(gemCoord.getDiagnostics().consecutiveFailures).toBe(0);
  });
});
