import { env } from '../config/env.js';
import { db } from '../database/client.js';
import { aiAuditLogs } from '../database/schema.js';
import { logger } from '../utils/logger.js';
import { aiCoordinator, type AiPriority } from './ai-coordinator.js';

export interface GroqCompletionOptions {
  operationType: 'commentary' | 'moderation' | 'ask_match' | 'innings_summary' | 'companion';
  matchId?: string;
  priority?: AiPriority;
  dedupeKey?: string;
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
  skippedByCoordinator?: boolean;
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

  const priority: AiPriority =
    options.priority ??
    (options.operationType === 'companion' || options.operationType === 'ask_match'
      ? 1
      : options.operationType === 'commentary'
        ? 3
        : 2);

  const outcome = await aiCoordinator.execute(
    {
      priority,
      operationType: options.operationType,
      matchId: options.matchId,
      dedupeKey: options.dedupeKey,
    },
    async () => {
      const execStart = Date.now();
      const deadlineMs = execStart + (options.timeoutMs ?? 8000);

      const sendCompletion = async (useJsonMode: boolean): Promise<Response> => {
        const remainingMs = Math.max(500, deadlineMs - Date.now());
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), remainingMs);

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

        try {
          return await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${env.GROQ_API_KEY}`,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
      };

      try {
        let usedJsonFallback = false;
        let attempt = 1;

        logger.info(
          {
            priority,
            operationType: options.operationType,
            matchId: options.matchId ?? null,
            model: env.GROQ_MODEL,
            jsonMode: Boolean(options.jsonMode),
          },
          'Groq completion request started'
        );

        let res = await sendCompletion(Boolean(options.jsonMode));

        if (res.status === 400 && options.jsonMode) {
          usedJsonFallback = true;
          attempt += 1;
          logger.warn(
            {
              priority,
              operationType: options.operationType,
              matchId: options.matchId ?? null,
              model: env.GROQ_MODEL,
              httpStatus: res.status,
              attempt,
            },
            'Groq HTTP 400 in jsonMode; retrying with prompt-enforced JSON'
          );
          res = await sendCompletion(false);
        } else if (
          ((res.status === 429 && priority === 1) || res.status >= 500) &&
          deadlineMs - Date.now() > 1200
        ) {
          const retryAfterSec = Number(res.headers.get('retry-after') ?? '0');
          const backoffMs =
            Number.isFinite(retryAfterSec) && retryAfterSec > 0
              ? Math.min(1500, Math.round(retryAfterSec * 1000))
              : 600;
          attempt += 1;
          logger.warn(
            {
              priority,
              operationType: options.operationType,
              matchId: options.matchId ?? null,
              model: env.GROQ_MODEL,
              httpStatus: res.status,
              backoffMs,
              attempt,
            },
            'Groq transient error; retrying once'
          );
          await new Promise((r) => setTimeout(r, backoffMs));
          res = await sendCompletion(Boolean(options.jsonMode));
        }

        const providerLatencyMs = Date.now() - execStart;

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          const errorMsg = `Groq HTTP ${res.status}: ${errText.slice(0, 120)}`;
          const errorCategory =
            res.status === 429
              ? 'rate_limited'
              : res.status === 400
                ? 'bad_request'
                : res.status >= 500
                  ? 'provider_5xx'
                  : 'http_error';

          if (res.status === 429 || res.status >= 500) {
            const retryAfterSec = Number(res.headers.get('retry-after') ?? '0');
            const retryAfterMs =
              Number.isFinite(retryAfterSec) && retryAfterSec > 0
                ? Math.round(retryAfterSec * 1000)
                : undefined;
            await aiCoordinator.recordFailure(res.status, retryAfterMs);
          }

          logger.warn(
            {
              priority,
              operationType: options.operationType,
              matchId: options.matchId ?? null,
              model: env.GROQ_MODEL,
              httpStatus: res.status,
              errorCategory,
              attempt,
              providerLatencyMs,
              fallbackUsed: true,
            },
            'Groq completion failed'
          );

          await recordAuditLog({
            operationType: options.operationType,
            matchId: options.matchId,
            status: 'error',
            durationMs: providerLatencyMs,
            fallbackUsed: true,
            metadata: {
              httpStatus: res.status,
              errorCategory,
              model: env.GROQ_MODEL,
              jsonModeFallback: usedJsonFallback,
            },
          });
          return { ok: false, content: null, durationMs: providerLatencyMs, error: errorMsg };
        }

        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = json.choices?.[0]?.message?.content?.trim() ?? null;

        if (!content) {
          logger.warn(
            {
              priority,
              operationType: options.operationType,
              matchId: options.matchId ?? null,
              model: env.GROQ_MODEL,
              errorCategory: 'empty_content',
              providerLatencyMs,
              fallbackUsed: true,
            },
            'Groq returned empty content'
          );
          await recordAuditLog({
            operationType: options.operationType,
            matchId: options.matchId,
            status: 'error',
            durationMs: providerLatencyMs,
            fallbackUsed: true,
            metadata: {
              reason: 'empty_content',
              model: env.GROQ_MODEL,
              jsonModeFallback: usedJsonFallback,
            },
          });
          return { ok: false, content: null, durationMs: providerLatencyMs, error: 'Empty Groq response' };
        }

        await aiCoordinator.recordSuccess();

        logger.info(
          {
            priority,
            operationType: options.operationType,
            matchId: options.matchId ?? null,
            model: env.GROQ_MODEL,
            httpStatus: res.status,
            attempt,
            providerLatencyMs,
            circuitState: 'closed',
            fallbackUsed: false,
          },
          'Groq completion succeeded'
        );

        await recordAuditLog({
          operationType: options.operationType,
          matchId: options.matchId,
          status: 'success',
          durationMs: providerLatencyMs,
          fallbackUsed: false,
          metadata: { model: env.GROQ_MODEL, jsonModeFallback: usedJsonFallback },
        });

        return { ok: true, content, durationMs: providerLatencyMs };
      } catch (err) {
        const providerLatencyMs = Date.now() - execStart;
        const isTimeout = err instanceof Error && err.name === 'AbortError';
        const errorCategory = isTimeout ? 'timeout' : 'network_error';
        const errorMsg = err instanceof Error ? err.message : 'Groq request failed';

        await aiCoordinator.recordFailure(undefined, undefined);

        logger.warn(
          {
            priority,
            operationType: options.operationType,
            matchId: options.matchId ?? null,
            model: env.GROQ_MODEL,
            errorCategory,
            err: errorMsg,
            providerLatencyMs,
            fallbackUsed: true,
          },
          'Groq completion threw exception'
        );

        await recordAuditLog({
          operationType: options.operationType,
          matchId: options.matchId,
          status: 'error',
          durationMs: providerLatencyMs,
          fallbackUsed: true,
          metadata: { error: errorMsg, errorCategory, model: env.GROQ_MODEL },
        });
        return { ok: false, content: null, durationMs: providerLatencyMs, error: errorMsg };
      }
    }
  );

  if (!outcome.executed || !outcome.result) {
    return {
      ok: false,
      content: null,
      durationMs: outcome.queueWaitMs,
      error: `Skipped by AI coordinator: ${outcome.skippedReason ?? 'unavailable'}`,
      skippedByCoordinator: true,
    };
  }

  return outcome.result;
}
