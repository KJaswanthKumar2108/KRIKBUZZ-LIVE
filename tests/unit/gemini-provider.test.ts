import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../apps/api/src/config/env.js';
import { db } from '../../apps/api/src/database/client.js';
import { logger } from '../../apps/api/src/utils/logger.js';
import { AiCoordinator } from '../../apps/api/src/services/ai-coordinator.js';
import { extractGeminiResponse, GeminiProvider } from '../../apps/api/src/services/gemini.js';
import {
  executeWithProviderFallback,
  type AiProvider,
} from '../../apps/api/src/services/ai-provider.js';
import { classifyCommentaryImportance } from '../../apps/api/src/workers/commentary.js';

function makeCoordinator(prefix: string) {
  return new AiCoordinator(
    () => null,
    () => ({
      minCommentaryIntervalMs: 0,
      circuitFailureThreshold: 2,
      circuitCooldownMs: 60000,
      maxQueueSize: 12,
      maxQueueWaitMs: 3000,
      maxConcurrent: 4,
      limiterWindowMs: 60000,
      globalRpmBudget: 6,
      p1RpmReservation: 3,
      globalTpmBudget: 6000,
      p1TpmReservation: 3000,
      keyPrefix: prefix,
    })
  );
}

describe('Gemini Primary Provider & Groq Fallback', () => {
  const origGeminiKey = env.GEMINI_API_KEY;
  const origGeminiModel = env.GEMINI_MODEL;

  beforeEach(() => {
    vi.restoreAllMocks();
    env.GEMINI_API_KEY = 'AIza_fake_secret_key_must_never_log';
    env.GEMINI_MODEL = 'gemini-3.8-flash';
    vi.spyOn(db, 'insert').mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    } as never);
  });

  afterEach(() => {
    env.GEMINI_API_KEY = origGeminiKey;
    env.GEMINI_MODEL = origGeminiModel;
  });

  it('1. succeeds on plain-text generation and reconciles usageMetadata tokens', async () => {
    const coord = makeCoordinator('test:gemini:1');
    const provider = new GeminiProvider(
      async () => ({
        text: 'Mumbai Mavericks reach 140/3 in 16.0 overs.',
        usageMetadata: { totalTokenCount: 145 },
      }),
      coord
    );

    const res = await provider.complete({
      operationType: 'commentary',
      matchId: 'demo',
      priority: 2,
      systemPrompt: 'One concise sentence.',
      userPrompt: '140/3 in 16 overs',
      maxTokens: 70,
    });

    expect(res.ok).toBe(true);
    expect(res.provider).toBe('gemini');
    expect(res.model).toBe('gemini-3.8-flash');
    expect(res.content).toContain('140/3');
  });

  it('2 & 3. passes responseMimeType + responseSchema for structured JSON output', async () => {
    const coord = makeCoordinator('test:gemini:2');
    let capturedConfig: Record<string, unknown> = {};
    const provider = new GeminiProvider(
      async ({ config }) => {
        capturedConfig = config;
        return {
          text: JSON.stringify({
            summary: 'Mumbai Mavericks scored 184/5 in 20 overs.',
            phases: ['Powerplay 52/1'],
            turningPoints: ['Wicket in over 15'],
            bowlingHighlights: ['Acharya 3/28'],
            situation: 'Strong total.',
          }),
          usageMetadata: { totalTokenCount: 310 },
        };
      },
      coord
    );

    const schema = { type: 'OBJECT', properties: { summary: { type: 'STRING' } } };
    const res = await provider.complete({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Return JSON',
      userPrompt: 'Summarize',
      jsonMode: true,
      responseSchema: schema,
      maxTokens: 400,
    });

    expect(res.ok).toBe(true);
    expect(capturedConfig.responseMimeType).toBe('application/json');
    expect(capturedConfig.responseSchema).toEqual(schema);
    expect(JSON.parse(res.content!).summary).toContain('184/5');
  });

  it('4 & 5. handles Gemini 429 + Retry-After and opens Gemini circuit breaker', async () => {
    const coord = makeCoordinator('test:gemini:429');
    const provider = new GeminiProvider(
      async () => {
        throw Object.assign(new Error('RESOURCE_EXHAUSTED: retry in 4.5s'), { status: 429 });
      },
      coord
    );

    const res = await provider.complete({
      operationType: 'commentary',
      matchId: 'demo',
      priority: 2,
      systemPrompt: 'Commentate',
      userPrompt: 'Ball',
      timeoutMs: 3000,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCategory).toBe('rate_limited');
    expect(res.httpStatus).toBe(429);
    expect(res.attempts).toBeGreaterThanOrEqual(1);
    expect(coord.getDiagnostics().circuitOpen).toBe(true);
  });

  it('6. handles Gemini AbortError timeout cleanly', async () => {
    const coord = makeCoordinator('test:gemini:timeout');
    const provider = new GeminiProvider(
      async () => {
        throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
      },
      coord
    );

    const res = await provider.complete({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Analyze',
      userPrompt: 'Pressure?',
      timeoutMs: 500,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCategory).toBe('timeout');
  });

  it('7. handles Gemini 5xx errors', async () => {
    const coord = makeCoordinator('test:gemini:5xx');
    const provider = new GeminiProvider(
      async () => {
        throw Object.assign(new Error('Internal Server Error'), { status: 503 });
      },
      coord
    );

    const res = await provider.complete({
      operationType: 'innings_summary',
      matchId: 'demo',
      priority: 2,
      systemPrompt: 'Summarize',
      userPrompt: 'Innings',
      timeoutMs: 500,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCategory).toBe('provider_5xx');
  });

  it('8. falls back to Groq when Gemini is unavailable with transient failure', async () => {
    const gemCoord = makeCoordinator('test:fb:gem');
    const groqCoord = makeCoordinator('test:fb:groq');

    const gemini: AiProvider = {
      name: 'gemini',
      isConfigured: () => true,
      getModel: () => 'gemini-3.8-flash',
      getCoordinator: () => gemCoord,
      complete: async () => ({
        ok: false,
        content: null,
        durationMs: 120,
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        errorCategory: 'rate_limited',
        error: '429',
      }),
    };
    const groq: AiProvider = {
      name: 'groq',
      isConfigured: () => true,
      getModel: () => 'qwen/qwen3.8-27b',
      getCoordinator: () => groqCoord,
      complete: async () => ({
        ok: true,
        content: '{"summary":"Groq fallback worked"}',
        durationMs: 180,
        provider: 'groq',
        model: 'qwen/qwen3.8-27b',
      }),
    };

    const res = await executeWithProviderFallback(
      {
        operationType: 'companion',
        matchId: 'demo',
        systemPrompt: 'sys',
        userPrompt: 'usr',
      },
      gemini,
      groq
    );

    expect(res.ok).toBe(true);
    expect(res.provider).toBe('groq');
  });

  it('9. does NOT fall back to Groq on Gemini auth_error', async () => {
    const gemCoord = makeCoordinator('test:auth:gem');
    const groqCoord = makeCoordinator('test:auth:groq');
    const groqSpy = vi.fn();

    const gemini = new GeminiProvider(
      async () => {
        throw Object.assign(new Error('API_KEY_INVALID'), { status: 401 });
      },
      gemCoord
    );
    const groq: AiProvider = {
      name: 'groq',
      isConfigured: () => true,
      getModel: () => 'qwen/qwen3.8-27b',
      getCoordinator: () => groqCoord,
      complete: groqSpy,
    };

    const res = await executeWithProviderFallback(
      {
        operationType: 'companion',
        matchId: 'demo',
        systemPrompt: 'sys',
        userPrompt: 'usr',
      },
      gemini,
      groq
    );

    expect(res.ok).toBe(false);
    expect(res.errorCategory).toBe('auth_error');
    expect(groqSpy).not.toHaveBeenCalled();
  });

  it('10, 11 & 13. keeps Gemini and Groq quotas and circuit breakers isolated', async () => {
    const gemCoord = makeCoordinator('test:iso:gem');
    const groqCoord = makeCoordinator('test:iso:groq');

    await gemCoord.recordFailure(429, 30000);
    expect(gemCoord.getDiagnostics().circuitOpen).toBe(true);
    expect(groqCoord.getDiagnostics().circuitOpen).toBe(false);

    // Priority 1 reserved capacity on Groq remains intact
    const r = await groqCoord.execute(
      { priority: 1, operationType: 'companion', estimatedTokens: 200 },
      async () => 'ok'
    );
    expect(r.executed).toBe(true);
  });

  it('14. routine commentary never qualifies for Gemini AI calls', () => {
    const importance = classifyCommentaryImportance({
      matchId: 'demo',
      seq: 5,
      innings: 1,
      overNumber: 1,
      ballInOver: 3,
      batter: 'A',
      bowler: 'B',
      runsBat: 1,
      extras: 0,
      totalRuns: 1,
      extraType: 'none',
      isLegal: true,
      isWicket: false,
      wicketType: 'none',
      dismissedPlayer: null,
    });
    expect(importance).toBe('routine');
  });

  it('16. never leaks GEMINI_API_KEY into logs', async () => {
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => logger);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const coord = makeCoordinator('test:gemini:logs');
    const provider = new GeminiProvider(
      async () => {
        throw Object.assign(new Error('API_KEY_INVALID'), { status: 401 });
      },
      coord
    );

    await provider.complete({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'sys',
      userPrompt: 'usr',
    });

    const allLogs = JSON.stringify([...infoSpy.mock.calls, ...warnSpy.mock.calls]);
    expect(allLogs).not.toContain('AIza_fake_secret_key_must_never_log');
  });

  it('17. uses configured ThinkingLevel.LOW or omits thinkingConfig when NONE, without sending MINIMAL', async () => {
    const coord = makeCoordinator('test:gemini:thinking');
    const seenConfigs: Array<Record<string, unknown>> = [];
    const provider = new GeminiProvider(
      async ({ config }) => {
        seenConfigs.push(config);
        return { text: 'OK', usageMetadata: { totalTokenCount: 25 } };
      },
      coord
    );

    const origLevel = env.GEMINI_THINKING_LEVEL;
    try {
      env.GEMINI_THINKING_LEVEL = 'LOW';
      await provider.complete({
        operationType: 'commentary',
        matchId: 'demo',
        priority: 1,
        systemPrompt: 'One sentence.',
        userPrompt: 'Ball 1',
      });
      expect(seenConfigs[0]?.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });

      env.GEMINI_THINKING_LEVEL = 'NONE';
      await provider.complete({
        operationType: 'commentary',
        matchId: 'demo',
        priority: 1,
        systemPrompt: 'One sentence.',
        userPrompt: 'Ball 2',
      });
      expect(seenConfigs[1]?.thinkingConfig).toBeUndefined();
      expect(coord.getDiagnostics().localQuotaUsage.activeRpm).toBe(2);
    } finally {
      env.GEMINI_THINKING_LEVEL = origLevel;
    }
  });

  it('18. does not retry non-schema HTTP 400, propagates error, and uses fresh AbortSignal on permitted retry', async () => {
    const coord = makeCoordinator('test:gemini:400-signal');
    const seenSignals: AbortSignal[] = [];
    const provider = new GeminiProvider(
      async ({ config }) => {
        seenSignals.push(config.abortSignal as AbortSignal);
        throw Object.assign(new Error('INVALID_ARGUMENT: unsupported thinking level'), { status: 400 });
      },
      coord
    );

    const res400 = await provider.complete({
      operationType: 'commentary',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'One sentence.',
      userPrompt: 'Ball 1',
    });

    expect(res400.ok).toBe(false);
    expect(res400.errorCategory).toBe('bad_request');
    expect(res400.httpStatus).toBe(400);
    expect(res400.attempts).toBe(1);
    expect(coord.getDiagnostics().localQuotaUsage.activeRpm).toBe(1);

    // Permitted retry on 5xx gets a fresh non-aborted AbortSignal and accounts for both attempts
    const coord2 = makeCoordinator('test:gemini:5xx-signal');
    const signals5xx: AbortSignal[] = [];
    let callNum = 0;
    const provider5xx = new GeminiProvider(
      async ({ config }) => {
        signals5xx.push(config.abortSignal as AbortSignal);
        callNum += 1;
        if (callNum === 1) {
          throw Object.assign(new Error('Service Unavailable'), { status: 503 });
        }
        return { text: 'Recovered on attempt 2', usageMetadata: { totalTokenCount: 30 } };
      },
      coord2
    );

    const res5xx = await provider5xx.complete({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Analyze.',
      userPrompt: 'Q?',
      timeoutMs: 5000,
      maxRetries: 1,
    });

    expect(res5xx.ok).toBe(true);
    expect(res5xx.attempts).toBe(2);
    expect(signals5xx).toHaveLength(2);
    expect(signals5xx[0]).not.toBe(signals5xx[1]);
    expect(signals5xx[1]?.aborted).toBe(false);
    // Retries must not double-charge RPM
    expect(coord2.getDiagnostics().localQuotaUsage.activeRpm).toBe(1);
  });

  it('19. does not retry 503/429 when maxRetries=0 and skipCircuitBreaker prevents opening circuit', async () => {
    const coord = makeCoordinator('test:gemini:no-immediate-retry');
    let calls = 0;
    const provider = new GeminiProvider(
      async () => {
        calls += 1;
        throw Object.assign(new Error('Model experiencing high demand'), { status: 503 });
      },
      coord
    );

    const res = await provider.complete({
      operationType: 'commentary',
      matchId: 'diag',
      priority: 1,
      systemPrompt: 'Reply concisely.',
      userPrompt: 'Reply with exactly: OK',
      timeoutMs: 5000,
      maxRetries: 0,
      skipCircuitBreaker: true,
    });

    expect(res.ok).toBe(false);
    expect(res.httpStatus).toBe(503);
    expect(res.attempts).toBe(1);
    expect(calls).toBe(1);
    expect(coord.getDiagnostics().circuitOpen).toBe(false);
  });

  it('21. enforces strict retry exhaustion, Retry-After deadline budget, no auth retry, and TPM reconciliation without double-charging', async () => {
    // 1) Retry exhaustion on repeated 503: maxRetries=1 -> 2 attempts, single RPM/TPM reservation kept on failure
    const coord503 = makeCoordinator('test:gemini:503-exhaust');
    let calls503 = 0;
    const p503 = new GeminiProvider(
      async () => {
        calls503 += 1;
        throw Object.assign(new Error('Service Unavailable'), { status: 503 });
      },
      coord503
    );
    const r503 = await p503.complete({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Summarize.',
      userPrompt: 'Score?',
      timeoutMs: 6000,
      maxRetries: 1,
    });
    expect(r503.ok).toBe(false);
    expect(r503.errorCategory).toBe('provider_5xx');
    expect(r503.attempts).toBe(2);
    expect(calls503).toBe(2);
    expect(coord503.getDiagnostics().localQuotaUsage.activeRpm).toBe(1);
    expect(coord503.getDiagnostics().localQuotaUsage.activeTpm).toBeGreaterThan(0);

    // 2) Retry-After exceeding caller deadline skips retry immediately
    const coord429 = makeCoordinator('test:gemini:429-deadline');
    let calls429 = 0;
    const p429 = new GeminiProvider(
      async () => {
        calls429 += 1;
        throw Object.assign(new Error('RESOURCE_EXHAUSTED: retry in 8.0s'), { status: 429 });
      },
      coord429
    );
    const r429 = await p429.complete({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Summarize.',
      userPrompt: 'Score?',
      timeoutMs: 3000,
      maxRetries: 2,
    });
    expect(r429.ok).toBe(false);
    expect(r429.errorCategory).toBe('rate_limited');
    expect(r429.attempts).toBe(1);
    expect(calls429).toBe(1);

    // 3) Auth error (401) never retries
    const coordAuth = makeCoordinator('test:gemini:auth-no-retry');
    let callsAuth = 0;
    const pAuth = new GeminiProvider(
      async () => {
        callsAuth += 1;
        throw Object.assign(new Error('API_KEY_INVALID'), { status: 401 });
      },
      coordAuth
    );
    const rAuth = await pAuth.complete({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Summarize.',
      userPrompt: 'Score?',
      timeoutMs: 5000,
      maxRetries: 2,
    });
    expect(rAuth.ok).toBe(false);
    expect(rAuth.errorCategory).toBe('auth_error');
    expect(rAuth.attempts).toBe(1);
    expect(callsAuth).toBe(1);

    // 4) Successful retry reconciles actual token usage without double-charging
    const coordOk = makeCoordinator('test:gemini:reconcile-ok');
    let okCalls = 0;
    const pOk = new GeminiProvider(
      async () => {
        okCalls += 1;
        if (okCalls === 1) {
          throw Object.assign(new Error('Model overloaded'), { status: 503 });
        }
        return { text: 'Recovered', usageMetadata: { totalTokenCount: 42 } };
      },
      coordOk
    );
    const rOk = await pOk.complete({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Summarize.',
      userPrompt: 'Score?',
      maxTokens: 200,
      timeoutMs: 6000,
      maxRetries: 1,
    });
    expect(rOk.ok).toBe(true);
    expect(rOk.attempts).toBe(2);
    expect(coordOk.getDiagnostics().localQuotaUsage.activeRpm).toBe(1);
    expect(coordOk.getDiagnostics().localQuotaUsage.activeTpm).toBe(42);
  });

  it('20. extracts valid text, falls back to non-thought parts, and diagnoses empty/blocked responses', async () => {
    // Valid text via response.text
    const valid = extractGeminiResponse({
      text: '  Match is evenly poised.  ',
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Match is evenly poised.' }] } }],
    });
    expect(valid.text).toBe('Match is evenly poised.');
    expect(valid.metadata).toEqual({
      finishReason: 'STOP',
      candidateCount: 1,
      partCount: 1,
      blockReason: null,
      hasText: true,
    });

    // Falls back to non-thought parts when response.text getter is empty, while ignoring thought parts
    const fromParts = extractGeminiResponse({
      text: '',
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [
              { thought: true, text: 'Internal reasoning' },
              { text: 'Actual answer.' },
            ],
          },
        },
      ],
    });
    expect(fromParts.text).toBe('Actual answer.');
    expect(fromParts.metadata.partCount).toBe(2);
    expect(fromParts.metadata.hasText).toBe(true);

    // Empty candidates
    const coord1 = makeCoordinator('test:gemini:empty-cand');
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const pEmptyCand = new GeminiProvider(async () => ({ text: '', candidates: [] }), coord1);
    const rEmptyCand = await pEmptyCand.complete({
      operationType: 'commentary',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'One line.',
      userPrompt: 'Score?',
    });
    expect(rEmptyCand.ok).toBe(false);
    expect(rEmptyCand.errorCategory).toBe('empty_content');
    expect(rEmptyCand.httpStatus).toBe(200);
    expect(rEmptyCand.error).toContain('candidates=0');

    // Empty parts (e.g. thought-only output hitting MAX_TOKENS)
    const coord2 = makeCoordinator('test:gemini:empty-parts');
    const pEmptyParts = new GeminiProvider(
      async () => ({
        text: undefined,
        candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ thought: true, text: 'thinking...' }] } }],
      }),
      coord2
    );
    const rEmptyParts = await pEmptyParts.complete({
      operationType: 'commentary',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'One line.',
      userPrompt: 'Score?',
    });
    expect(rEmptyParts.ok).toBe(false);
    expect(rEmptyParts.errorCategory).toBe('empty_content');
    expect(rEmptyParts.error).toContain('finishReason=MAX_TOKENS');
    expect(rEmptyParts.error).toContain('parts=1');

    // Blocked response
    const coord3 = makeCoordinator('test:gemini:blocked');
    const pBlocked = new GeminiProvider(
      async () => ({
        text: '',
        candidates: [],
        promptFeedback: { blockReason: 'SAFETY' },
      }),
      coord3
    );
    const rBlocked = await pBlocked.complete({
      operationType: 'commentary',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'One line.',
      userPrompt: 'Score?',
    });
    expect(rBlocked.ok).toBe(false);
    expect(rBlocked.errorCategory).toBe('empty_content');
    expect(rBlocked.error).toContain('blockReason=SAFETY');
    expect(warnSpy).toHaveBeenCalled();
  });
});
