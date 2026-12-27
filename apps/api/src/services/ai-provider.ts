import { env } from '../config/env.js';
import type { AiCoordinator, AiPriority } from './ai-coordinator.js';
import { logger } from '../utils/logger.js';

export type AiProviderName = 'gemini' | 'groq';

export type AiErrorCategory =
  | 'auth_error'
  | 'bad_request'
  | 'rate_limited'
  | 'provider_5xx'
  | 'timeout'
  | 'network_error'
  | 'not_configured'
  | 'coordinator_skipped'
  | 'empty_content';

export interface AiCompletionOptions {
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
  responseSchema?: Record<string, unknown>;
  /** Explicit bounded transient retry count (0..1). Defaults to 0 (no automatic retry). */
  maxRetries?: number;
  /** When true (e.g. isolated diagnostics), do not trip the shared circuit breaker on failure. */
  skipCircuitBreaker?: boolean;
}

export interface AiCompletionResult {
  ok: boolean;
  content: string | null;
  durationMs: number;
  provider?: AiProviderName;
  model?: string;
  httpStatus?: number;
  attempts?: number;
  error?: string;
  errorCategory?: AiErrorCategory;
  skippedByCoordinator?: boolean;
}

export interface AiProvider {
  readonly name: AiProviderName;
  isConfigured(): boolean;
  getModel(): string;
  getCoordinator(): AiCoordinator;
  complete(options: AiCompletionOptions): Promise<AiCompletionResult>;
}

const NON_FALLBACK_CATEGORIES = new Set<AiErrorCategory>(['auth_error', 'bad_request']);

export function resolvePriority(options: AiCompletionOptions): AiPriority {
  return (
    options.priority ??
    (options.operationType === 'companion' || options.operationType === 'ask_match'
      ? 1
      : options.operationType === 'commentary'
        ? 3
        : 2)
  );
}

export async function executeWithProviderFallback(
  options: AiCompletionOptions,
  primary: AiProvider,
  fallback: AiProvider | null
): Promise<AiCompletionResult> {
  if (primary.isConfigured()) {
    const primaryRes = await primary.complete(options);
    if (primaryRes.ok) {
      return primaryRes;
    }

    if (primaryRes.errorCategory && NON_FALLBACK_CATEGORIES.has(primaryRes.errorCategory)) {
      logger.warn(
        {
          primaryProvider: primary.name,
          errorCategory: primaryRes.errorCategory,
          operationType: options.operationType,
          matchId: options.matchId ?? null,
        },
        'Primary AI provider failed with non-fallback error; skipping fallback'
      );
      return primaryRes;
    }

    const priority = resolvePriority(options);
    if (options.operationType === 'commentary' && priority >= 2) {
      logger.info(
        {
          primaryProvider: primary.name,
          priority,
          errorCategory: primaryRes.errorCategory ?? 'unknown',
          operationType: options.operationType,
          matchId: options.matchId ?? null,
        },
        'Background commentary unavailable on primary provider; skipping secondary fallback to preserve P1 quota'
      );
      return primaryRes;
    }

    if (fallback && fallback.name !== primary.name && fallback.isConfigured()) {
      logger.warn(
        {
          primaryProvider: primary.name,
          primaryHttpStatus: primaryRes.httpStatus ?? null,
          primaryAttempts: primaryRes.attempts ?? 1,
          fallbackProvider: fallback.name,
          errorCategory: primaryRes.errorCategory ?? 'unknown',
          operationType: options.operationType,
          matchId: options.matchId ?? null,
        },
        'Primary AI provider unavailable; attempting configured fallback provider'
      );
      const fallbackRes = await fallback.complete(options);
      if (fallbackRes.ok) {
        logger.info(
          {
            primaryProvider: primary.name,
            primaryErrorCategory: primaryRes.errorCategory ?? 'unknown',
            fallbackProvider: fallback.name,
            fallbackSuccess: true,
            operationType: options.operationType,
            matchId: options.matchId ?? null,
          },
          'Secondary AI fallback provider succeeded'
        );
      }
      return fallbackRes;
    }

    return primaryRes;
  }

  if (fallback && fallback.name !== primary.name && fallback.isConfigured()) {
    return fallback.complete(options);
  }

  return {
    ok: false,
    content: null,
    durationMs: 0,
    provider: primary.name,
    model: primary.getModel(),
    errorCategory: 'not_configured',
    error: `Primary provider (${primary.name}) is not configured`,
  };
}

export function selectConfiguredProviders(
  gemini: AiProvider,
  groq: AiProvider
): { primary: AiProvider; fallback: AiProvider | null } {
  const primary = env.AI_PROVIDER === 'groq' ? groq : gemini;
  const fallback =
    env.AI_FALLBACK_PROVIDER === 'none'
      ? null
      : env.AI_FALLBACK_PROVIDER === 'gemini'
        ? gemini
        : groq;
  return {
    primary,
    fallback: fallback && fallback.name !== primary.name ? fallback : null,
  };
}
