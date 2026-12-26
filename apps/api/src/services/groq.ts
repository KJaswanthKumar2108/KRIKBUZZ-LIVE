import { env } from '../config/env.js';
import { db } from '../database/client.js';
import { aiAuditLogs } from '../database/schema.js';
import { logger } from '../utils/logger.js';

export interface GroqCompletionOptions {
  operationType: 'commentary' | 'moderation' | 'ask_match' | 'innings_summary' | 'companion';
  matchId?: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
}

export interface GroqCompletionResult {
  ok: boolean;
  content: string | null;
  durationMs: number;
  error?: string;
}

export function isGroqConfigured(): boolean {
  return Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.trim().length > 0);
}

async function recordAuditLog(params: {
  operationType: string;
  matchId?: string;
  status: 'success' | 'fallback' | 'error';
  durationMs: number;
  fallbackUsed: boolean;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(aiAuditLogs).values({
      operationType: params.operationType,
      matchId: params.matchId ?? null,
      status: params.status,
      durationMs: params.durationMs,
      fallbackUsed: params.fallbackUsed,
      metadata: params.metadata ?? {},
    });
  } catch (err) {
    logger.debug({ err }, 'Failed to write AI audit log');
  }
}

export async function logAiAudit(
  operationType: string,
  status: 'success' | 'fallback' | 'error',
  durationMs: number,
  fallbackUsed: boolean,
  matchId?: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  await recordAuditLog({ operationType, status, durationMs, fallbackUsed, matchId, metadata });
}

export async function callGroq(options: GroqCompletionOptions): Promise<GroqCompletionResult> {
  const start = Date.now();

  if (!isGroqConfigured()) {
    return {
      ok: false,
      content: null,
      durationMs: 0,
      error: 'GROQ_API_KEY not configured',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 6000);

  const sendCompletion = async (useJsonMode: boolean): Promise<Response> => {
    const body: Record<string, unknown> = {
      model: env.GROQ_MODEL,
      messages: [
        {
          role: 'system',
          content:
            options.jsonMode && !useJsonMode
              ? `${options.systemPrompt}\n\nReturn ONLY a single valid JSON object with no markdown fences or extra text.`
              : options.systemPrompt,
        },
        { role: 'user', content: options.userPrompt },
      ],
      temperature: options.temperature ?? 0.4,
      max_tokens: options.maxTokens ?? 160,
    };

    if (useJsonMode) {
      body.response_format = { type: 'json_object' };
    }

    return fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  };

  try {
    let usedJsonFallback = false;
    let res = await sendCompletion(Boolean(options.jsonMode));

    if (res.status === 400 && options.jsonMode) {
      usedJsonFallback = true;
      res = await sendCompletion(false);
    }

    const durationMs = Date.now() - start;

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const errorMsg = `Groq HTTP ${res.status}: ${errText.slice(0, 120)}`;
      await recordAuditLog({
        operationType: options.operationType,
        matchId: options.matchId,
        status: 'error',
        durationMs,
        fallbackUsed: true,
        metadata: { httpStatus: res.status, model: env.GROQ_MODEL, jsonModeFallback: usedJsonFallback },
      });
      return { ok: false, content: null, durationMs, error: errorMsg };
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content?.trim() ?? null;

    if (!content) {
      await recordAuditLog({
        operationType: options.operationType,
        matchId: options.matchId,
        status: 'error',
        durationMs,
        fallbackUsed: true,
        metadata: { reason: 'empty_content', model: env.GROQ_MODEL, jsonModeFallback: usedJsonFallback },
      });
      return { ok: false, content: null, durationMs, error: 'Empty Groq response' };
    }

    await recordAuditLog({
      operationType: options.operationType,
      matchId: options.matchId,
      status: 'success',
      durationMs,
      fallbackUsed: false,
      metadata: { model: env.GROQ_MODEL, jsonModeFallback: usedJsonFallback },
    });

    return { ok: true, content, durationMs };
  } catch (err) {
    const durationMs = Date.now() - start;
    const errorMsg = err instanceof Error ? err.message : 'Groq request failed';
    await recordAuditLog({
      operationType: options.operationType,
      matchId: options.matchId,
      status: 'error',
      durationMs,
      fallbackUsed: true,
      metadata: { error: errorMsg, model: env.GROQ_MODEL },
    });
    return { ok: false, content: null, durationMs, error: errorMsg };
  } finally {
    clearTimeout(timeout);
  }
}
