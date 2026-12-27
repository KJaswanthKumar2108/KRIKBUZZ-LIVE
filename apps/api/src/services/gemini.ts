import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { estimateRequestTokens, geminiCoordinator } from './ai-coordinator.js';
import {
  resolvePriority,
  type AiCompletionOptions,
  type AiCompletionResult,
  type AiErrorCategory,
  type AiProvider,
} from './ai-provider.js';
import { logAiAudit } from './groq.js';

export interface GeminiResponseMetadata {
  finishReason: string | null;
  candidateCount: number;
  partCount: number;
  blockReason: string | null;
  hasText: boolean;
}

export interface GeminiGenerateResponse {
  text?: string;
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

export type GeminiGenerateFn = (params: {
  apiKey: string;
  model: string;
  contents: string;
  config: Record<string, unknown>;
}) => Promise<GeminiGenerateResponse>;

export function extractGeminiResponse(response: GeminiGenerateResponse): {
  text: string | undefined;
  metadata: GeminiResponseMetadata;
} {
  const firstCandidate = response.candidates?.[0];
  const parts = firstCandidate?.content?.parts ?? [];
  let extracted = response.text?.trim() ?? '';

  if (!extracted && parts.length > 0) {
    extracted = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join('')
      .trim();
  }

  const text = extracted.length > 0 ? extracted : undefined;
  return {
    text,
    metadata: {
      finishReason: firstCandidate?.finishReason ?? null,
      candidateCount: response.candidates?.length ?? 0,
      partCount: parts.length,
      blockReason: response.promptFeedback?.blockReason ?? null,
      hasText: Boolean(text),
    },
  };
}

const defaultGeminiGenerate: GeminiGenerateFn = async ({ apiKey, model, contents, config }) => {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      retryOptions: {
        attempts: 1,
      },
    },
  });
  const response = await ai.models.generateContent({
    model,
    contents,
    config: config as never,
  });
  return {
    text: response.text,
    candidates: response.candidates?.map((c) => ({
      finishReason: c.finishReason,
      content: c.content
        ? {
            parts: c.content.parts?.map((p) => ({
              text: p.text,
              thought: p.thought,
            })),
          }
        : undefined,
    })),
    promptFeedback: response.promptFeedback
      ? { blockReason: response.promptFeedback.blockReason }
      : undefined,
    usageMetadata: response.usageMetadata
      ? {
          promptTokenCount: response.usageMetadata.promptTokenCount,
          candidatesTokenCount: response.usageMetadata.candidatesTokenCount,
          totalTokenCount: response.usageMetadata.totalTokenCount,
        }
      : undefined,
  };
};

function extractRetryAfterMs(err: unknown): number | undefined {
  const e = err as { headers?: { get?: (k: string) => string | null }; message?: string };
  const headerVal = e?.headers?.get?.('retry-after');
  if (headerVal) {
    const sec = Number(headerVal);
    if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000);
    const dateMs = Date.parse(headerVal);
    if (Number.isFinite(dateMs)) {
      const delta = dateMs - Date.now();
      if (delta > 0) return delta;
    }
  }
  const match = e?.message?.match(/retry in\s+([0-9]+(?:\.[0-9]+)?)s/i);
  if (match?.[1]) {
    const sec = Number(match[1]);
    if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000);
  }
  return undefined;
}

function classifyGeminiError(err: unknown): {
  statusCode?: number;
  category: AiErrorCategory;
  message: string;
} {
  const e = err as { status?: number; statusCode?: number; name?: string; message?: string };
  const statusCode = typeof e?.status === 'number' ? e.status : e?.statusCode;
  const msg = e?.message || 'Gemini request failed';

  if (e?.name === 'AbortError' || /abort|timed out|timeout/i.test(msg)) {
    return { statusCode, category: 'timeout', message: msg };
  }
  if (statusCode === 401 || statusCode === 403 || /API_KEY_INVALID|permission denied|unauthorized/i.test(msg)) {
    return { statusCode: statusCode ?? 401, category: 'auth_error', message: 'Gemini authentication failed' };
  }
  if (statusCode === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(msg)) {
    return { statusCode: 429, category: 'rate_limited', message: msg.slice(0, 140) };
  }
  if (statusCode === 400 || /INVALID_ARGUMENT/i.test(msg)) {
    return { statusCode: 400, category: 'bad_request', message: msg.slice(0, 140) };
  }
  if (statusCode !== undefined && statusCode >= 500) {
    return { statusCode, category: 'provider_5xx', message: msg.slice(0, 140) };
  }
  return { statusCode, category: 'network_error', message: msg.slice(0, 140) };
}

export class GeminiProvider implements AiProvider {
  readonly name = 'gemini' as const;

  constructor(
    private readonly generateFn: GeminiGenerateFn = defaultGeminiGenerate,
    private readonly coordinator = geminiCoordinator
  ) {}

  isConfigured(): boolean {
    return Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
  }

  getModel(): string {
    return env.GEMINI_MODEL;
  }

  getCoordinator() {
    return this.coordinator;
  }

  async complete(options: AiCompletionOptions): Promise<AiCompletionResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        content: null,
        durationMs: 0,
        provider: 'gemini',
        model: this.getModel(),
        errorCategory: 'not_configured',
        error: 'GEMINI_API_KEY not configured',
      };
    }

    const priority = resolvePriority(options);
    const maxTokens = options.maxTokens ?? 256;
    const totalTimeoutMs = Math.max(1000, options.timeoutMs ?? 15000);
    const deadlineAt = Date.now() + totalTimeoutMs;
    const model = this.getModel();
    const defaultRetries = priority <= 2 ? 2 : 0;
    const maxRetries = Math.min(2, Math.max(0, options.maxRetries ?? defaultRetries));

    const initialEstimatedTokens = estimateRequestTokens(
      options.systemPrompt,
      options.userPrompt,
      maxTokens,
      env.GEMINI_TOKEN_SAFETY_MULTIPLIER
    );

    const outcome = await this.coordinator.execute(
      {
        priority,
        operationType: options.operationType,
        matchId: options.matchId,
        dedupeKey: options.dedupeKey,
        estimatedTokens: initialEstimatedTokens,
      },
      async (ctx) => {
        const overallStart = Date.now();
        let attempt = 0;
        let useSchema = Boolean(options.responseSchema);
        let sysPrompt = options.systemPrompt;

        let lastText: string | undefined;
        let lastMetadata: GeminiResponseMetadata | undefined;
        let lastTotalTokens: number | undefined;
        let lastErr: unknown;

        while (true) {
          attempt += 1;
          const remainingMs = deadlineAt - Date.now();
          if (remainingMs < 500) {
            lastErr = lastErr ?? Object.assign(new Error('Request deadline exceeded'), { name: 'AbortError' });
            break;
          }

          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), remainingMs);

          const config: Record<string, unknown> = {
            systemInstruction: sysPrompt,
            maxOutputTokens: maxTokens,
            abortSignal: controller.signal,
          };

          if (!model.startsWith('gemini-3.5-flash-lite')) {
            config.temperature = options.temperature ?? 0.3;
          }

          if (model.startsWith('gemini-3') && env.GEMINI_THINKING_LEVEL !== 'NONE') {
            config.thinkingConfig = {
              thinkingLevel: ThinkingLevel[env.GEMINI_THINKING_LEVEL],
            };
          }

          if (options.jsonMode) {
            config.responseMimeType = 'application/json';
            if (useSchema && options.responseSchema) {
              config.responseSchema = options.responseSchema;
            }
          }

          logger.info(
            {
              provider: 'gemini',
              priority,
              operationType: options.operationType,
              matchId: options.matchId ?? null,
              model,
              jsonMode: Boolean(options.jsonMode),
              attempt,
              estimatedTokens: ctx.estimatedTokens,
              rpmRemaining: ctx.rpmRemaining,
              enforcementMode: ctx.enforcementMode,
            },
            'Gemini completion request started'
          );

          try {
            const response = await this.generateFn({
              apiKey: env.GEMINI_API_KEY,
              model,
              contents: options.userPrompt,
              config,
            });
            const extracted = extractGeminiResponse(response);
            lastText = extracted.text;
            lastMetadata = extracted.metadata;
            lastTotalTokens = response.usageMetadata?.totalTokenCount;
            lastErr = undefined;
            break;
          } catch (err) {
            lastErr = err;
            const classified = classifyGeminiError(err);

            // Non-retryable errors: auth, safety/non-schema bad_request, timeout
            if (classified.category === 'auth_error' || classified.category === 'timeout' || classified.category === 'network_error') {
              break;
            }

            if (classified.category === 'bad_request') {
              if (options.jsonMode && useSchema && attempt === 1) {
                useSchema = false;
                sysPrompt = `${options.systemPrompt}\n\nReturn ONLY a valid JSON object.`;
                if (deadlineAt - Date.now() >= 1000) {
                  continue;
                }
              }
              break;
            }

            // Transient 503/5xx or 429: bounded retry with Retry-After or exponential backoff + jitter
            if (attempt > maxRetries) {
              break;
            }

            const retryAfterMs = extractRetryAfterMs(err);
            const baseMs = classified.category === 'rate_limited' ? 1500 : 750;
            const expMs = baseMs * Math.pow(2, attempt - 1);
            const jitterMs = Math.floor(Math.random() * 350);
            const backoffMs = retryAfterMs ?? expMs + jitterMs;

            const timeLeft = deadlineAt - Date.now();
            // Do not retry beyond the caller's deadline (leave at least 1000ms for the retry call)
            if (timeLeft - backoffMs < 1000) {
              break;
            }

            logger.info(
              {
                provider: 'gemini',
                operationType: options.operationType,
                model,
                attempt,
                nextAttempt: attempt + 1,
                errorCategory: classified.category,
                httpStatus: classified.statusCode ?? null,
                backoffMs,
                respectedRetryAfter: Boolean(retryAfterMs),
              },
              'Retrying Gemini request after transient error'
            );

            await new Promise((r) => setTimeout(r, backoffMs));
          } finally {
            clearTimeout(timer);
          }
        }

        return {
          text: lastText,
          responseMetadata: lastMetadata,
          totalTokens: lastTotalTokens,
          err: lastErr,
          attempts: attempt,
          durationMs: Date.now() - overallStart,
          requestId: ctx.requestId,
          estimatedTokens: ctx.estimatedTokens,
          rpmRemaining: ctx.rpmRemaining,
          enforcementMode: ctx.enforcementMode,
        };
      }
    );

    if (!outcome.executed || !outcome.result) {
      return {
        ok: false,
        content: null,
        durationMs: outcome.queueWaitMs,
        provider: 'gemini',
        model,
        attempts: 0,
        errorCategory: 'coordinator_skipped',
        error: `Skipped by Gemini coordinator: ${outcome.skippedReason ?? 'unavailable'}`,
        skippedByCoordinator: true,
      };
    }

    const res = outcome.result;
    const attempt = res.attempts;

    if (res.err) {
      const classified = classifyGeminiError(res.err);
      if (
        !options.skipCircuitBreaker &&
        (classified.category === 'rate_limited' || classified.category === 'provider_5xx' || classified.category === 'timeout')
      ) {
        const retryAfterMs = extractRetryAfterMs(res.err);
        await this.coordinator.recordFailure(classified.statusCode, retryAfterMs, classified.category);
      } else {
        this.coordinator.recordErrorEvent(classified.category);
      }

      logger.warn(
        {
          provider: 'gemini',
          priority,
          operationType: options.operationType,
          matchId: options.matchId ?? null,
          model,
          httpStatus: classified.statusCode ?? null,
          errorCategory: classified.category,
          attempt,
          providerLatencyMs: res.durationMs,
          estimatedTokens: res.estimatedTokens,
          rpmRemaining: res.rpmRemaining,
          enforcementMode: res.enforcementMode,
          fallbackUsed: true,
        },
        'Gemini completion failed'
      );

      await logAiAudit(options.operationType, 'error', res.durationMs, true, options.matchId, {
        provider: 'gemini',
        model,
        errorCategory: classified.category,
        httpStatus: classified.statusCode ?? null,
        attempts: attempt,
      });

      return {
        ok: false,
        content: null,
        durationMs: res.durationMs,
        provider: 'gemini',
        model,
        httpStatus: classified.statusCode,
        attempts: attempt,
        errorCategory: classified.category,
        error: classified.message,
      };
    }

    if (typeof res.totalTokens === 'number' && res.totalTokens > 0 && res.requestId) {
      await this.coordinator.reconcileUsage(res.requestId, res.totalTokens);
    }

    if (!res.text) {
      const meta = res.responseMetadata ?? {
        finishReason: null,
        candidateCount: 0,
        partCount: 0,
        blockReason: null,
        hasText: false,
      };
      this.coordinator.recordErrorEvent('empty_content');
      logger.warn(
        {
          provider: 'gemini',
          priority,
          operationType: options.operationType,
          matchId: options.matchId ?? null,
          model,
          attempt,
          providerLatencyMs: res.durationMs,
          finishReason: meta.finishReason,
          candidateCount: meta.candidateCount,
          partCount: meta.partCount,
          blockReason: meta.blockReason,
          hasText: meta.hasText,
        },
        'Gemini returned empty content'
      );
      await logAiAudit(options.operationType, 'error', res.durationMs, true, options.matchId, {
        provider: 'gemini',
        model,
        errorCategory: 'empty_content',
        finishReason: meta.finishReason,
        candidateCount: meta.candidateCount,
        partCount: meta.partCount,
        blockReason: meta.blockReason,
      });
      const detailParts = [
        meta.blockReason ? `blockReason=${meta.blockReason}` : null,
        meta.finishReason ? `finishReason=${meta.finishReason}` : null,
        `candidates=${meta.candidateCount}`,
        `parts=${meta.partCount}`,
      ]
        .filter(Boolean)
        .join(', ');
      return {
        ok: false,
        content: null,
        durationMs: res.durationMs,
        provider: 'gemini',
        model,
        httpStatus: 200,
        attempts: attempt,
        errorCategory: 'empty_content',
        error: `Empty Gemini response (${detailParts})`,
      };
    }

    await this.coordinator.recordSuccess();

    logger.info(
      {
        provider: 'gemini',
        priority,
        operationType: options.operationType,
        matchId: options.matchId ?? null,
        model,
        attempt,
        providerLatencyMs: res.durationMs,
        estimatedTokens: res.estimatedTokens,
        actualTokens: res.totalTokens ?? null,
        rpmRemaining: res.rpmRemaining,
        enforcementMode: res.enforcementMode,
        circuitState: 'closed',
        fallbackUsed: false,
      },
      'Gemini completion succeeded'
    );

    await logAiAudit(options.operationType, 'success', res.durationMs, false, options.matchId, {
      provider: 'gemini',
      model,
      actualTokens: res.totalTokens ?? null,
    });

    return {
      ok: true,
      content: res.text,
      durationMs: res.durationMs,
      provider: 'gemini',
      model,
      httpStatus: 200,
      attempts: attempt,
    };
  }
}

export const geminiProvider = new GeminiProvider();
