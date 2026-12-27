import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Type } from '@google/genai';
import { z } from 'zod';
import { env } from '../../apps/api/src/config/env.js';
import { pool } from '../../apps/api/src/database/client.js';
import { geminiProvider } from '../../apps/api/src/services/gemini.js';
import type { AiCompletionResult } from '../../apps/api/src/services/ai-provider.js';

const hasGeminiKey = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
const runReliability = process.env.GEMINI_LIVE_RELIABILITY === '1';

const resolvedModel =
  process.env.GEMINI_RELIABILITY_MODEL?.trim() ||
  process.env.GEMINI_MODEL?.trim() ||
  'gemini-3.5-flash-lite';

const VALID_THINKING_LEVELS = new Set(['NONE', 'LOW', 'MEDIUM', 'HIGH']);
const rawThinkingLevel = process.env.GEMINI_THINKING_LEVEL?.trim().toUpperCase();
const resolvedThinkingLevel: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH' =
  rawThinkingLevel && VALID_THINKING_LEVELS.has(rawThinkingLevel)
    ? (rawThinkingLevel as 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH')
    : 'NONE';

let poolClosed = false;
async function closePoolOnce(): Promise<void> {
  if (poolClosed) return;
  poolClosed = true;
  await pool.end();
}

function logSafeFailure(label: string, res: AiCompletionResult): void {
  if (res.ok) return;
  console.error(`[Gemini Live Smoke Failure: ${label}]`, {
    provider: res.provider ?? 'gemini',
    model: res.model ?? resolvedModel,
    errorCategory: res.errorCategory ?? 'unknown',
    httpStatus: res.httpStatus ?? null,
    attempts: res.attempts ?? 1,
    durationMs: res.durationMs,
    error: res.error ?? 'Unknown error',
  });
}

const origModel = env.GEMINI_MODEL;
const origThinkingLevel = env.GEMINI_THINKING_LEVEL;

beforeAll(() => {
  if (!hasGeminiKey) return;
  env.GEMINI_MODEL = resolvedModel;
  env.GEMINI_THINKING_LEVEL = resolvedThinkingLevel;
  geminiProvider.getCoordinator().resetForTests();
});

afterAll(async () => {
  env.GEMINI_MODEL = origModel;
  env.GEMINI_THINKING_LEVEL = origThinkingLevel;
  if (hasGeminiKey) {
    await closePoolOnce();
  }
});

describe.skipIf(!hasGeminiKey)('Live Gemini Smoke Test (requires GEMINI_API_KEY)', () => {
  it('completes plain-text and structured JSON requests with configured Gemini model', async () => {
    const textRes = await geminiProvider.complete({
      operationType: 'commentary',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Write one short cricket commentary sentence using only provided facts.',
      userPrompt: 'Mumbai Mavericks 152/4 after 17.2 overs; Arjun Mehta hits 4 off Anirudh Acharya.',
      maxTokens: 120,
      timeoutMs: 20000,
      maxRetries: 0,
      skipCircuitBreaker: true,
    });

    logSafeFailure('smoke-plain-text', textRes);
    console.info(
      '[Gemini Live Smoke]',
      JSON.stringify({
        kind: 'plain_text',
        ok: textRes.ok,
        model: textRes.model ?? resolvedModel,
        httpStatus: textRes.httpStatus ?? (textRes.ok ? 200 : null),
        durationMs: textRes.durationMs,
        errorCategory: textRes.errorCategory ?? null,
      })
    );
    expect(textRes.ok).toBe(true);
    expect(textRes.provider).toBe('gemini');
    expect(textRes.model).toBe(resolvedModel);
    expect(textRes.attempts).toBe(1);
    expect(textRes.content?.length).toBeGreaterThan(5);

    const jsonRes = await geminiProvider.complete({
      operationType: 'companion',
      matchId: 'demo',
      priority: 1,
      systemPrompt: 'Return ONLY JSON grounded in the provided score.',
      userPrompt: 'Score: 152/4 in 17.2 overs.',
      jsonMode: true,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
        },
        required: ['summary'],
      },
      maxTokens: 200,
      timeoutMs: 20000,
      maxRetries: 0,
      skipCircuitBreaker: true,
    });

    logSafeFailure('smoke-structured-json', jsonRes);
    console.info(
      '[Gemini Live Smoke]',
      JSON.stringify({
        kind: 'structured_json',
        ok: jsonRes.ok,
        model: jsonRes.model ?? resolvedModel,
        httpStatus: jsonRes.httpStatus ?? (jsonRes.ok ? 200 : null),
        durationMs: jsonRes.durationMs,
        errorCategory: jsonRes.errorCategory ?? null,
      })
    );
    expect(jsonRes.ok).toBe(true);
    expect(jsonRes.model).toBe(resolvedModel);
    expect(jsonRes.attempts).toBe(1);
    const parsed = JSON.parse(jsonRes.content ?? '{}') as { summary?: string };
    expect(typeof parsed.summary).toBe('string');
    expect(parsed.summary!.length).toBeGreaterThan(5);
  }, 45000);
});

const StructuredReliabilitySchema = z.object({
  summary: z.string().min(5),
  keyFactors: z.array(z.string().min(1)).min(1),
});

describe.skipIf(!hasGeminiKey || !runReliability)(
  'Opt-In Gemini Repeated Reliability Test (GEMINI_LIVE_RELIABILITY=1)',
  () => {
    it('passes 5 sequential plain-text and 3 sequential structured JSON requests with bounded retries', async () => {
      const records: Array<{
        index: number;
        kind: 'plain_text' | 'structured_json';
        ok: boolean;
        model: string;
        httpStatus: number | null;
        attempts: number;
        durationMs: number;
        errorCategory: string | null;
      }> = [];

      for (let i = 1; i <= 5; i += 1) {
        const res = await geminiProvider.complete({
          operationType: 'commentary',
          matchId: 'demo',
          priority: 1,
          systemPrompt: 'Reply concisely with one cricket commentary sentence using only provided facts.',
          userPrompt: `Ball ${i}: Mumbai Mavericks ${140 + i}/3 in 16.${i} overs.`,
          maxTokens: 96,
          timeoutMs: 25000,
          maxRetries: 2,
          skipCircuitBreaker: true,
        });
        logSafeFailure(`plain-text-${i}`, res);
        records.push({
          index: i,
          kind: 'plain_text',
          ok: res.ok,
          model: res.model ?? resolvedModel,
          httpStatus: res.httpStatus ?? (res.ok ? 200 : null),
          attempts: res.attempts ?? 1,
          durationMs: res.durationMs,
          errorCategory: res.errorCategory ?? null,
        });
        expect(res.ok).toBe(true);
        expect(res.model).toBe(resolvedModel);
        expect(res.attempts).toBeGreaterThanOrEqual(1);
        expect(res.content?.trim().length).toBeGreaterThan(0);
      }

      for (let j = 1; j <= 3; j += 1) {
        const res = await geminiProvider.complete({
          operationType: 'companion',
          matchId: 'demo',
          priority: 1,
          systemPrompt: 'Return ONLY a valid JSON object matching the schema.',
          userPrompt: `Innings snapshot ${j}: Score ${150 + j}/4 in 17.${j} overs.`,
          jsonMode: true,
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              keyFactors: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['summary', 'keyFactors'],
          },
          maxTokens: 220,
          timeoutMs: 25000,
          maxRetries: 2,
          skipCircuitBreaker: true,
        });
        logSafeFailure(`structured-json-${j}`, res);
        let schemaValid = false;
        if (res.ok && res.content) {
          const parsed = StructuredReliabilitySchema.safeParse(JSON.parse(res.content));
          schemaValid = parsed.success;
        }
        records.push({
          index: j,
          kind: 'structured_json',
          ok: res.ok && schemaValid,
          model: res.model ?? resolvedModel,
          httpStatus: res.httpStatus ?? (res.ok ? 200 : null),
          attempts: res.attempts ?? 1,
          durationMs: res.durationMs,
          errorCategory: res.errorCategory ?? (res.ok && !schemaValid ? 'schema_invalid' : null),
        });
        expect(res.ok).toBe(true);
        expect(res.model).toBe(resolvedModel);
        expect(res.attempts).toBeGreaterThanOrEqual(1);
        expect(schemaValid).toBe(true);
      }

      console.info('[Gemini Live Reliability Summary]', JSON.stringify(records, null, 2));
    }, 240000);
  }
);
