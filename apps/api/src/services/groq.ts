import { env } from '../config/env.js';
import { db } from '../database/client.js';
import { aiAuditLogs } from '../database/schema.js';
import { logger } from '../utils/logger.js';
import {
  estimateRequestTokens,
  groqCoordinator,
  type AiPriority,
} from './ai-coordinator.js';
import type {
  AiCompletionOptions,
  AiCompletionResult,
  AiErrorCategory,
  AiProvider,
} from './ai-provider.js';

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

export class GroqProvider implements AiProvider {
  readonly name = 'groq' as const;

  isConfigured(): boolean {
    return isGroqConfigured();
  }

  getModel(): string {
    return env.GROQ_MODEL;
  }

  getCoordinator() {
    return groqCoordinator;
  }

  async complete(options: AiCompletionOptions): Promise<AiCompletionResult> {
    return callGroq(options);
  }
}

export const groqProvider = new GroqProvider();

export async function callGroq(options: GroqCompletionOptions): Promise<AiCompletionResult> {
  if (!isGroqConfigured()) {
    return {
      ok: false,
      content: null,
      durationMs: 0,
      provider: 'groq',
      model: env.GROQ_MODEL,
      errorCategory: 'not_configured',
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

  const maxTokens = options.maxTokens ?? 160;
  const deadlineMs = Date.now() + (options.timeoutMs ?? 8000);

  const runSingleProviderAttempt = async (
    useJsonMode: boolean,
    attemptNum: number,
    sysPrompt: string
  ): Promise<{
    res?: Response;
    durationMs: number;
    skippedByCoordinator?: boolean;
    skipError?: string;
    requestId?: string;
    estimatedTokens: number;
    rpmRemaining?: number;
    tpmRemaining?: number;
    enforcementMode?: 'redis_distributed' | 'local_fallback';
    threwErr?: unknown;
  }> => {
    const estimatedTokens = estimateRequestTokens(
      sysPrompt,
      options.userPrompt,
      maxTokens,
      env.AI_TOKEN_SAFETY_MULTIPLIER
    );
    const outcome = await groqCoordinator.execute(
      {
        priority,
        operationType: options.operationType,
        matchId: options.matchId,
        dedupeKey: attemptNum === 1 ? options.dedupeKey : undefined,
        estimatedTokens,
      },
      async (ctx) => {
        const execStart = Date.now();
        const remainingMs = Math.max(500, deadlineMs - Date.now());
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), remainingMs);

        const body: Record<string, unknown> = {
          model: env.GROQ_MODEL,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: options.userPrompt },
          ],
          temperature: options.temperature ?? 0.4,
          max_tokens: maxTokens,
        };
        if (useJsonMode) {
          body.response_format = { type: 'json_object' };
        }

        logger.info(
          {
            priority,
            operationType: options.operationType,
            matchId: options.matchId ?? null,
            model: env.GROQ_MODEL,
            jsonMode: useJsonMode,
            attempt: attemptNum,
            estimatedTokens: ctx.estimatedTokens,
            rpmRemaining: ctx.rpmRemaining,
            enforcementMode: ctx.enforcementMode,
          },
          'Groq completion request started'
        );

        try {
          const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${env.GROQ_API_KEY}`,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
          return {
            res,
            durationMs: Date.now() - execStart,
            requestId: ctx.requestId,
            estimatedTokens: ctx.estimatedTokens,
            rpmRemaining: ctx.rpmRemaining,
            tpmRemaining: ctx.tpmRemaining,
            enforcementMode: ctx.enforcementMode,
          };
        } catch (err) {
          return {
            threwErr: err,
            durationMs: Date.now() - execStart,
            requestId: ctx.requestId,
            estimatedTokens: ctx.estimatedTokens,
            rpmRemaining: ctx.rpmRemaining,
            tpmRemaining: ctx.tpmRemaining,
            enforcementMode: ctx.enforcementMode,
          };
        } finally {
          clearTimeout(timer);
        }
      }
    );

    if (!outcome.executed || !outcome.result) {
      return {
        durationMs: outcome.queueWaitMs,
        skippedByCoordinator: true,
        skipError: `Skipped by AI coordinator: ${outcome.skippedReason ?? 'unavailable'}`,
        estimatedTokens,
        rpmRemaining: outcome.rpmRemaining,
        tpmRemaining: outcome.tpmRemaining,
        enforcementMode: outcome.enforcementMode,
      };
    }

    return outcome.result;
  };

  let attempt = 1;
  let usedJsonFallback = false;
  let attemptOutcome = await runSingleProviderAttempt(
    Boolean(options.jsonMode),
    attempt,
    options.systemPrompt
  );

  if (attemptOutcome.skippedByCoordinator) {
    return {
      ok: false,
      content: null,
      durationMs: attemptOutcome.durationMs,
      provider: 'groq',
      model: env.GROQ_MODEL,
      errorCategory: 'coordinator_skipped',
      error: attemptOutcome.skipError,
      skippedByCoordinator: true,
    };
  }

  if (attemptOutcome.res?.status === 400 && options.jsonMode) {
    usedJsonFallback = true;
    attempt += 1;
    logger.warn(
      {
        priority,
        operationType: options.operationType,
        matchId: options.matchId ?? null,
        model: env.GROQ_MODEL,
        httpStatus: 400,
        attempt,
      },
      'Groq HTTP 400 in jsonMode; retrying with prompt-enforced JSON'
    );
    const fallbackPrompt = `${options.systemPrompt}\n\nReturn ONLY a single valid JSON object with no markdown fences or extra text.`;
    const nextOutcome = await runSingleProviderAttempt(false, attempt, fallbackPrompt);
    if (!nextOutcome.skippedByCoordinator) {
      attemptOutcome = nextOutcome;
    }
  } else if (
    attemptOutcome.res &&
    ((attemptOutcome.res.status === 429 && priority === 1) || attemptOutcome.res.status >= 500) &&
    deadlineMs - Date.now() > 1200
  ) {
    const retryAfterSec = Number(attemptOutcome.res.headers.get('retry-after') ?? '0');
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
        httpStatus: attemptOutcome.res.status,
        backoffMs,
        attempt,
      },
      'Groq transient error; retrying once'
    );
    await new Promise((r) => setTimeout(r, backoffMs));
    const nextOutcome = await runSingleProviderAttempt(
      Boolean(options.jsonMode),
      attempt,
      options.systemPrompt
    );
    if (!nextOutcome.skippedByCoordinator) {
      attemptOutcome = nextOutcome;
    }
  }

  if (attemptOutcome.threwErr) {
    const err = attemptOutcome.threwErr;
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const errorCategory: AiErrorCategory = isTimeout ? 'timeout' : 'network_error';
    const errorMsg = err instanceof Error ? err.message : 'Groq request failed';

    await groqCoordinator.recordFailure(undefined, undefined, errorCategory);

    logger.warn(
      {
        priority,
        operationType: options.operationType,
        matchId: options.matchId ?? null,
        model: env.GROQ_MODEL,
        errorCategory,
        err: errorMsg,
        providerLatencyMs: attemptOutcome.durationMs,
        estimatedTokens: attemptOutcome.estimatedTokens,
        enforcementMode: attemptOutcome.enforcementMode,
        fallbackUsed: true,
      },
      'Groq completion threw exception'
    );

    await recordAuditLog({
      operationType: options.operationType,
      matchId: options.matchId,
      status: 'error',
      durationMs: attemptOutcome.durationMs,
      fallbackUsed: true,
      metadata: { error: errorMsg, errorCategory, model: env.GROQ_MODEL },
    });
    return {
      ok: false,
      content: null,
      durationMs: attemptOutcome.durationMs,
      provider: 'groq',
      model: env.GROQ_MODEL,
      errorCategory,
      error: errorMsg,
    };
  }

  const res = attemptOutcome.res!;
  const providerLatencyMs = attemptOutcome.durationMs;

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const errorMsg = `Groq HTTP ${res.status}: ${errText.slice(0, 120)}`;
    const errorCategory: AiErrorCategory =
      res.status === 401 || res.status === 403
        ? 'auth_error'
        : res.status === 429
          ? 'rate_limited'
          : res.status === 400
            ? 'bad_request'
            : res.status >= 500
              ? 'provider_5xx'
              : 'network_error';

    if (res.status === 429 || res.status >= 500) {
      const retryAfterSec = Number(res.headers.get('retry-after') ?? '0');
      const retryAfterMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.round(retryAfterSec * 1000)
          : undefined;
      await groqCoordinator.recordFailure(res.status, retryAfterMs, errorCategory);
    } else {
      groqCoordinator.recordErrorEvent(errorCategory);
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
        estimatedTokens: attemptOutcome.estimatedTokens,
        rpmRemaining: attemptOutcome.rpmRemaining,
        enforcementMode: attemptOutcome.enforcementMode,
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
    return {
      ok: false,
      content: null,
      durationMs: providerLatencyMs,
      provider: 'groq',
      model: env.GROQ_MODEL,
      httpStatus: res.status,
      attempts: attempt,
      errorCategory,
      error: errorMsg,
    };
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  const actualTokens = json.usage?.total_tokens;
  if (typeof actualTokens === 'number' && attemptOutcome.requestId) {
    await groqCoordinator.reconcileUsage(attemptOutcome.requestId, actualTokens);
  }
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
        estimatedTokens: attemptOutcome.estimatedTokens,
        actualTokens: actualTokens ?? null,
        enforcementMode: attemptOutcome.enforcementMode,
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
    return {
      ok: false,
      content: null,
      durationMs: providerLatencyMs,
      provider: 'groq',
      model: env.GROQ_MODEL,
      errorCategory: 'empty_content',
      error: 'Empty Groq response',
    };
  }

  await groqCoordinator.recordSuccess();

  logger.info(
    {
      priority,
      operationType: options.operationType,
      matchId: options.matchId ?? null,
      model: env.GROQ_MODEL,
      httpStatus: res.status,
      attempt,
      providerLatencyMs,
      estimatedTokens: attemptOutcome.estimatedTokens,
      actualTokens: actualTokens ?? null,
      rpmRemaining: attemptOutcome.rpmRemaining,
      enforcementMode: attemptOutcome.enforcementMode,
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
    metadata: {
      model: env.GROQ_MODEL,
      jsonModeFallback: usedJsonFallback,
      actualTokens: actualTokens ?? null,
    },
  });

  return {
    ok: true,
    content,
    durationMs: providerLatencyMs,
    provider: 'groq',
    model: env.GROQ_MODEL,
    httpStatus: res.status,
    attempts: attempt,
  };
}
