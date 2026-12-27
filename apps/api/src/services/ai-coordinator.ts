import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { pubsub } from './pubsub.js';

export type AiPriority = 1 | 2 | 3;

export interface AiCoordinatorConfig {
  minCommentaryIntervalMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
  maxQueueSize: number;
  maxQueueWaitMs: number;
  maxConcurrent: number;
  limiterWindowMs?: number;
  globalRpmBudget?: number;
  p1RpmReservation?: number;
  globalTpmBudget?: number;
  p1TpmReservation?: number;
  tokenSafetyMultiplier?: number;
  keyPrefix?: string;
}

export interface AiExecutionRequest {
  priority: AiPriority;
  operationType: string;
  matchId?: string;
  dedupeKey?: string;
  estimatedTokens?: number;
}

export interface AiExecutionContext {
  requestId: string;
  estimatedTokens: number;
  rpmRemaining: number;
  tpmRemaining: number;
  enforcementMode: 'redis_distributed' | 'local_fallback';
}

export interface AiExecutionOutcome<T> {
  executed: boolean;
  skippedReason?:
    | 'circuit_open'
    | 'interval_throttled'
    | 'duplicate'
    | 'queue_full'
    | 'queue_timeout'
    | 'rpm_limit'
    | 'tpm_limit';
  queueWaitMs: number;
  redisCoordinated: boolean;
  enforcementMode: 'redis_distributed' | 'local_fallback';
  rpmRemaining?: number;
  tpmRemaining?: number;
  estimatedTokens: number;
  result?: T;
}

interface QueuedItem {
  priority: AiPriority;
  operationType: string;
  matchId?: string;
  dedupeKey?: string;
  enqueuedAt: number;
  run: (queueWaitMs: number) => void;
  rejectTimeout: (reason: 'queue_timeout' | 'queue_full') => void;
  timer: NodeJS.Timeout;
}

export function estimateRequestTokens(
  systemPrompt: string,
  userPrompt: string,
  maxOutputTokens: number,
  safetyMultiplier = env.AI_TOKEN_SAFETY_MULTIPLIER
): number {
  const rawInputTokens = (systemPrompt.length + userPrompt.length) / 3.5;
  const conservativeInput = Math.ceil(rawInputTokens * Math.max(1, safetyMultiplier));
  return Math.max(1, conservativeInput + Math.max(0, maxOutputTokens));
}

const OPEN_CIRCUIT_LUA = `
local openKey = KEYS[1]
local failKey = KEYS[2]
local newOpenUntil = tonumber(ARGV[1])
local ttlMs = tonumber(ARGV[2])
local current = tonumber(redis.call('GET', openKey) or '0')
if newOpenUntil > current then
  redis.call('SET', openKey, tostring(newOpenUntil), 'PX', ttlMs)
end
local failures = redis.call('INCR', failKey)
redis.call('PEXPIRE', failKey, math.max(ttlMs, 120000))
return { redis.call('GET', openKey), failures }
`;

// Atomic rolling-window RPM + TPM limiter with Priority 1 reservation using Redis TIME
const ACQUIRE_QUOTA_LUA = `
local rpmKey = KEYS[1]
local tpmKey = KEYS[2]

local windowMs = tonumber(ARGV[1])
local globalRpm = tonumber(ARGV[2])
local p1RpmReserve = tonumber(ARGV[3])
local globalTpm = tonumber(ARGV[4])
local p1TpmReserve = tonumber(ARGV[5])
local priority = tonumber(ARGV[6])
local estTokens = tonumber(ARGV[7])
local reqId = ARGV[8]

local t = redis.call('TIME')
local nowMs = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local cutoff = nowMs - windowMs

redis.call('ZREMRANGEBYSCORE', rpmKey, '-inf', cutoff)
redis.call('ZREMRANGEBYSCORE', tpmKey, '-inf', cutoff)

local activeRpm = tonumber(redis.call('ZCARD', rpmKey))
local tpmMembers = redis.call('ZRANGE', tpmKey, 0, -1)
local activeTpm = 0
for _, m in ipairs(tpmMembers) do
  local sep = string.find(m, ':')
  if sep then
    local val = tonumber(string.sub(m, sep + 1)) or 0
    activeTpm = activeTpm + val
  end
end

local rpmAllowedLimit = globalRpm
local tpmAllowedLimit = globalTpm
if priority >= 2 then
  rpmAllowedLimit = math.max(0, globalRpm - p1RpmReserve)
  tpmAllowedLimit = math.max(0, globalTpm - p1TpmReserve)
end

if activeRpm + 1 > rpmAllowedLimit then
  local remRpm = math.max(0, rpmAllowedLimit - activeRpm)
  local remTpm = math.max(0, tpmAllowedLimit - activeTpm)
  return { 0, 'rpm_limit', remRpm, remTpm }
end

if activeTpm + estTokens > tpmAllowedLimit then
  local remRpm = math.max(0, rpmAllowedLimit - activeRpm)
  local remTpm = math.max(0, tpmAllowedLimit - activeTpm)
  return { 0, 'tpm_limit', remRpm, remTpm }
end

redis.call('ZADD', rpmKey, nowMs, reqId)
redis.call('ZADD', tpmKey, nowMs, reqId .. ':' .. tostring(estTokens))
redis.call('PEXPIRE', rpmKey, windowMs + 5000)
redis.call('PEXPIRE', tpmKey, windowMs + 5000)

local remRpm = math.max(0, rpmAllowedLimit - (activeRpm + 1))
local remTpm = math.max(0, tpmAllowedLimit - (activeTpm + estTokens))
return { 1, 'ok', remRpm, remTpm }
`;

const RECONCILE_TOKENS_LUA = `
local tpmKey = KEYS[1]
local reqId = ARGV[1]
local actualTokens = tonumber(ARGV[2])
local windowMs = tonumber(ARGV[3])

local members = redis.call('ZRANGE', tpmKey, 0, -1, 'WITHSCORES')
local prefix = reqId .. ':'
for i = 1, #members, 2 do
  local member = members[i]
  local score = members[i + 1]
  if string.sub(member, 1, #prefix) == prefix then
    redis.call('ZREM', tpmKey, member)
    redis.call('ZADD', tpmKey, score, reqId .. ':' .. tostring(actualTokens))
    redis.call('PEXPIRE', tpmKey, windowMs + 5000)
    return 1
  end
end
return 0
`;

const RELEASE_UNSENT_LUA = `
local rpmKey = KEYS[1]
local tpmKey = KEYS[2]
local reqId = ARGV[1]

redis.call('ZREM', rpmKey, reqId)
local members = redis.call('ZRANGE', tpmKey, 0, -1)
local prefix = reqId .. ':'
for _, member in ipairs(members) do
  if string.sub(member, 1, #prefix) == prefix then
    redis.call('ZREM', tpmKey, member)
  end
end
return 1
`;

export class AiCoordinator {
  private queue: QueuedItem[] = [];
  private activeCount = 0;
  private localInFlightDedupe = new Set<string>();
  private localOpenUntil = 0;
  private localFailures = 0;
  private localLastCommentaryAt = 0;
  private localLastProbeAt = 0;
  private localRpmEntries: Array<{ id: string; ts: number }> = [];
  private localTpmEntries: Array<{ id: string; ts: number; tokens: number }> = [];
  private degradedLogged = false;
  private lastSuccessfulAt: string | null = null;
  private lastErrorCategory: string | null = null;
  private errorCount = 0;

  private stats = {
    executed: 0,
    skippedCircuitOpen: 0,
    skippedInterval: 0,
    skippedDuplicate: 0,
    skippedRpmLimit: 0,
    skippedTpmLimit: 0,
    skippedQueueFull: 0,
    skippedQueueTimeout: 0,
    redisErrors: 0,
  };

  constructor(
    private readonly getRedis: () => Redis | null = () => pubsub.getCommandClient(),
    private readonly getConfig: () => AiCoordinatorConfig = () => ({
      minCommentaryIntervalMs: env.AI_COMMENTARY_MIN_INTERVAL_MS,
      circuitFailureThreshold: env.AI_CIRCUIT_BREAKER_THRESHOLD,
      circuitCooldownMs: env.AI_CIRCUIT_BREAKER_COOLDOWN_MS,
      maxQueueSize: env.AI_COORDINATOR_MAX_QUEUE,
      maxQueueWaitMs: env.AI_COORDINATOR_MAX_WAIT_MS,
      maxConcurrent: 2,
      limiterWindowMs: env.AI_LIMITER_WINDOW_MS,
      globalRpmBudget: env.AI_GLOBAL_RPM_BUDGET,
      p1RpmReservation: env.AI_P1_RPM_RESERVATION,
      globalTpmBudget: env.AI_GLOBAL_TPM_BUDGET,
      p1TpmReservation: env.AI_P1_TPM_RESERVATION,
      tokenSafetyMultiplier: env.AI_TOKEN_SAFETY_MULTIPLIER,
      keyPrefix: env.AI_LIMITER_KEY_PREFIX,
    })
  ) {}

  private resolvedConfig() {
    const cfg = this.getConfig();
    return {
      ...cfg,
      limiterWindowMs: cfg.limiterWindowMs ?? 60000,
      globalRpmBudget: cfg.globalRpmBudget ?? 6,
      p1RpmReservation: cfg.p1RpmReservation ?? 3,
      globalTpmBudget: cfg.globalTpmBudget ?? 6000,
      p1TpmReservation: cfg.p1TpmReservation ?? 3000,
      tokenSafetyMultiplier: cfg.tokenSafetyMultiplier ?? 1.2,
      keyPrefix: cfg.keyPrefix ?? 'ai',
    };
  }

  private prefix(): string {
    return this.resolvedConfig().keyPrefix;
  }

  private pruneLocalQuota(now: number, windowMs: number): void {
    const cutoff = now - windowMs;
    this.localRpmEntries = this.localRpmEntries.filter((e) => e.ts > cutoff);
    this.localTpmEntries = this.localTpmEntries.filter((e) => e.ts > cutoff);
  }

  private acquireLocalQuota(
    priority: AiPriority,
    estimatedTokens: number,
    reqId: string
  ): { admitted: boolean; reason?: 'rpm_limit' | 'tpm_limit'; rpmRemaining: number; tpmRemaining: number } {
    const cfg = this.resolvedConfig();
    const now = Date.now();
    this.pruneLocalQuota(now, cfg.limiterWindowMs);

    const activeRpm = this.localRpmEntries.length;
    const activeTpm = this.localTpmEntries.reduce((sum, e) => sum + e.tokens, 0);

    const rpmLimit =
      priority >= 2 ? Math.max(0, cfg.globalRpmBudget - cfg.p1RpmReservation) : cfg.globalRpmBudget;
    const tpmLimit =
      priority >= 2 ? Math.max(0, cfg.globalTpmBudget - cfg.p1TpmReservation) : cfg.globalTpmBudget;

    if (activeRpm + 1 > rpmLimit) {
      return {
        admitted: false,
        reason: 'rpm_limit',
        rpmRemaining: Math.max(0, rpmLimit - activeRpm),
        tpmRemaining: Math.max(0, tpmLimit - activeTpm),
      };
    }

    if (activeTpm + estimatedTokens > tpmLimit) {
      return {
        admitted: false,
        reason: 'tpm_limit',
        rpmRemaining: Math.max(0, rpmLimit - activeRpm),
        tpmRemaining: Math.max(0, tpmLimit - activeTpm),
      };
    }

    this.localRpmEntries.push({ id: reqId, ts: now });
    this.localTpmEntries.push({ id: reqId, ts: now, tokens: estimatedTokens });

    return {
      admitted: true,
      rpmRemaining: Math.max(0, rpmLimit - (activeRpm + 1)),
      tpmRemaining: Math.max(0, tpmLimit - (activeTpm + estimatedTokens)),
    };
  }

  private async acquireQuota(
    priority: AiPriority,
    estimatedTokens: number,
    reqId: string
  ): Promise<{
    admitted: boolean;
    reason?: 'rpm_limit' | 'tpm_limit';
    rpmRemaining: number;
    tpmRemaining: number;
    enforcementMode: 'redis_distributed' | 'local_fallback';
  }> {
    const cfg = this.resolvedConfig();
    const redis = this.getRedis();

    if (redis) {
      try {
        const res = (await redis.eval(
          ACQUIRE_QUOTA_LUA,
          2,
          `${this.prefix()}:quota:rpm`,
          `${this.prefix()}:quota:tpm`,
          String(cfg.limiterWindowMs),
          String(cfg.globalRpmBudget),
          String(cfg.p1RpmReservation),
          String(cfg.globalTpmBudget),
          String(cfg.p1TpmReservation),
          String(priority),
          String(estimatedTokens),
          reqId
        )) as [number, string, number, number];

        this.degradedLogged = false;
        const admitted = Number(res[0]) === 1;
        const reasonStr = String(res[1]);
        return {
          admitted,
          reason: !admitted ? (reasonStr === 'tpm_limit' ? 'tpm_limit' : 'rpm_limit') : undefined,
          rpmRemaining: Number(res[2] ?? 0),
          tpmRemaining: Number(res[3] ?? 0),
          enforcementMode: 'redis_distributed',
        };
      } catch {
        this.stats.redisErrors += 1;
      }
    }

    if (!this.degradedLogged) {
      this.degradedLogged = true;
      logger.warn(
        { enforcementMode: 'local_fallback' },
        'Redis AI quota enforcement unavailable; using conservative local fallback limiter'
      );
    }
    const local = this.acquireLocalQuota(priority, estimatedTokens, reqId);
    return { ...local, enforcementMode: 'local_fallback' };
  }

  async reconcileUsage(requestId: string, actualTokens: number): Promise<void> {
    if (!Number.isFinite(actualTokens) || actualTokens < 0) return;
    const rounded = Math.round(actualTokens);
    const localEntry = this.localTpmEntries.find((e) => e.id === requestId);
    if (localEntry) {
      localEntry.tokens = rounded;
    }

    const redis = this.getRedis();
    if (redis) {
      try {
        await redis.eval(
          RECONCILE_TOKENS_LUA,
          1,
          `${this.prefix()}:quota:tpm`,
          requestId,
          String(rounded),
          String(this.resolvedConfig().limiterWindowMs)
        );
      } catch {
        this.stats.redisErrors += 1;
      }
    }
  }

  async releaseUnsent(requestId: string): Promise<void> {
    this.localRpmEntries = this.localRpmEntries.filter((e) => e.id !== requestId);
    this.localTpmEntries = this.localTpmEntries.filter((e) => e.id !== requestId);

    const redis = this.getRedis();
    if (redis) {
      try {
        await redis.eval(
          RELEASE_UNSENT_LUA,
          2,
          `${this.prefix()}:quota:rpm`,
          `${this.prefix()}:quota:tpm`,
          requestId
        );
      } catch {
        this.stats.redisErrors += 1;
      }
    }
  }

  private async isCircuitOpen(priority: AiPriority): Promise<{
    open: boolean;
    openUntil: number;
    redisCoordinated: boolean;
  }> {
    const now = Date.now();
    const redis = this.getRedis();
    let openUntil = this.localOpenUntil;
    let redisCoordinated = false;

    if (redis) {
      try {
        const raw = await redis.get(`${this.prefix()}:cb:open_until`);
        redisCoordinated = true;
        if (raw) {
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) {
            openUntil = Math.max(openUntil, parsed);
            this.localOpenUntil = openUntil;
          }
        }
      } catch {
        this.stats.redisErrors += 1;
      }
    }

    if (openUntil <= now) {
      return { open: false, openUntil: 0, redisCoordinated };
    }

    if (priority === 1) {
      if (redis) {
        try {
          const acquired = await redis.set(`${this.prefix()}:cb:probe`, '1', 'PX', 3000, 'NX');
          if (acquired === 'OK') {
            return { open: false, openUntil, redisCoordinated: true };
          }
          return { open: true, openUntil, redisCoordinated: true };
        } catch {
          this.stats.redisErrors += 1;
        }
      }
      if (now - this.localLastProbeAt >= 3000) {
        this.localLastProbeAt = now;
        return { open: false, openUntil, redisCoordinated: false };
      }
    }

    return { open: true, openUntil, redisCoordinated };
  }

  private async claimCommentaryIntervalGate(): Promise<{ allowed: boolean; redisCoordinated: boolean }> {
    const cfg = this.resolvedConfig();
    const now = Date.now();
    const redis = this.getRedis();

    if (redis) {
      try {
        const acquired = await redis.set(
          `${this.prefix()}:commentary:slot`,
          String(now),
          'PX',
          cfg.minCommentaryIntervalMs,
          'NX'
        );
        return { allowed: acquired === 'OK', redisCoordinated: true };
      } catch {
        this.stats.redisErrors += 1;
      }
    }

    if (now - this.localLastCommentaryAt < cfg.minCommentaryIntervalMs) {
      return { allowed: false, redisCoordinated: false };
    }
    this.localLastCommentaryAt = now;
    return { allowed: true, redisCoordinated: false };
  }

  private async claimDedupe(dedupeKey: string): Promise<{ unique: boolean; redisCoordinated: boolean }> {
    if (this.localInFlightDedupe.has(dedupeKey)) {
      return { unique: false, redisCoordinated: false };
    }

    const redis = this.getRedis();
    if (redis) {
      try {
        const acquired = await redis.set(`${this.prefix()}:dedupe:${dedupeKey}`, '1', 'PX', 120000, 'NX');
        if (acquired !== 'OK') {
          return { unique: false, redisCoordinated: true };
        }
        this.localInFlightDedupe.add(dedupeKey);
        return { unique: true, redisCoordinated: true };
      } catch {
        this.stats.redisErrors += 1;
      }
    }

    this.localInFlightDedupe.add(dedupeKey);
    return { unique: true, redisCoordinated: false };
  }

  async recordSuccess(): Promise<void> {
    const wasOpen = this.localOpenUntil > Date.now() || this.localFailures > 0;
    this.localOpenUntil = 0;
    this.localFailures = 0;
    this.lastSuccessfulAt = new Date().toISOString();
    this.lastErrorCategory = null;

    const redis = this.getRedis();
    if (redis) {
      try {
        await redis.del(`${this.prefix()}:cb:open_until`, `${this.prefix()}:cb:failures`);
      } catch {
        this.stats.redisErrors += 1;
      }
    }

    if (wasOpen) {
      logger.info({ circuitState: 'closed' }, 'AI circuit breaker closed after successful completion');
    }
  }

  recordErrorEvent(category: string): void {
    this.errorCount += 1;
    this.lastErrorCategory = category;
  }

  async recordFailure(httpStatus?: number, retryAfterMs?: number, category?: string): Promise<void> {
    const cfg = this.resolvedConfig();
    this.localFailures += 1;
    this.errorCount += 1;
    this.lastErrorCategory = category ?? (httpStatus === 429 ? 'rate_limited' : 'provider_error');

    const shouldOpen = httpStatus === 429 || this.localFailures >= cfg.circuitFailureThreshold;
    if (!shouldOpen) return;

    const jitter = Math.floor(Math.random() * 1500);
    let cooldownMs: number;
    if (httpStatus === 429 && this.localFailures < cfg.circuitFailureThreshold) {
      // Single transient 429: honor Retry-After (bounded) instead of locking out for the full 60s cooldown
      cooldownMs = Math.min(30_000, Math.max(retryAfterMs ?? 5_000, 5_000)) + jitter;
    } else {
      const exponent = Math.max(0, this.localFailures - cfg.circuitFailureThreshold);
      const backoff = Math.min(300_000, cfg.circuitCooldownMs * Math.pow(2, Math.min(exponent, 3)));
      cooldownMs = Math.max(retryAfterMs ?? 0, backoff) + jitter;
    }
    const openUntil = Date.now() + cooldownMs;
    this.localOpenUntil = Math.max(this.localOpenUntil, openUntil);

    const redis = this.getRedis();
    let redisCoordinated = false;
    if (redis) {
      try {
        await redis.eval(
          OPEN_CIRCUIT_LUA,
          2,
          `${this.prefix()}:cb:open_until`,
          `${this.prefix()}:cb:failures`,
          String(openUntil),
          String(cooldownMs)
        );
        redisCoordinated = true;
      } catch {
        this.stats.redisErrors += 1;
      }
    }

    logger.warn(
      {
        httpStatus: httpStatus ?? null,
        circuitState: 'open',
        cooldownMs,
        consecutiveFailures: this.localFailures,
        redisCoordinated,
      },
      'AI circuit breaker opened'
    );
  }

  private pump(): void {
    const cfg = this.resolvedConfig();
    while (this.activeCount < cfg.maxConcurrent && this.queue.length > 0) {
      this.queue.sort((a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt);
      const next = this.queue.shift()!;
      clearTimeout(next.timer);
      this.activeCount += 1;
      next.run(Date.now() - next.enqueuedAt);
    }
  }

  async execute<T>(
    req: AiExecutionRequest,
    fn: (ctx: AiExecutionContext) => Promise<T>
  ): Promise<AiExecutionOutcome<T>> {
    const cfg = this.resolvedConfig();
    const estimatedTokens = Math.max(1, Math.round(req.estimatedTokens ?? 300));
    const requestId = randomUUID();

    const circuit = await this.isCircuitOpen(req.priority);
    if (circuit.open) {
      this.stats.skippedCircuitOpen += 1;
      logger.info(
        {
          priority: req.priority,
          operationType: req.operationType,
          matchId: req.matchId ?? null,
          circuitState: 'open',
          rejectionReason: 'circuit_open',
          cooldownMs: Math.max(0, circuit.openUntil - Date.now()),
          enforcementMode: circuit.redisCoordinated ? 'redis_distributed' : 'local_fallback',
          fallbackUsed: true,
        },
        'AI request skipped because circuit breaker is open'
      );
      return {
        executed: false,
        skippedReason: 'circuit_open',
        queueWaitMs: 0,
        redisCoordinated: circuit.redisCoordinated,
        enforcementMode: circuit.redisCoordinated ? 'redis_distributed' : 'local_fallback',
        estimatedTokens,
      };
    }

    if (req.dedupeKey) {
      const dedupe = await this.claimDedupe(req.dedupeKey);
      if (!dedupe.unique) {
        this.stats.skippedDuplicate += 1;
        return {
          executed: false,
          skippedReason: 'duplicate',
          queueWaitMs: 0,
          redisCoordinated: dedupe.redisCoordinated,
          enforcementMode: dedupe.redisCoordinated ? 'redis_distributed' : 'local_fallback',
          estimatedTokens,
        };
      }
    }

    let redisCoordinated = circuit.redisCoordinated;
    if (req.priority >= 2 && req.operationType === 'commentary') {
      const gate = await this.claimCommentaryIntervalGate();
      redisCoordinated = redisCoordinated || gate.redisCoordinated;
      if (!gate.allowed) {
        this.stats.skippedInterval += 1;
        if (req.dedupeKey) this.localInFlightDedupe.delete(req.dedupeKey);
        return {
          executed: false,
          skippedReason: 'interval_throttled',
          queueWaitMs: 0,
          redisCoordinated,
          enforcementMode: redisCoordinated ? 'redis_distributed' : 'local_fallback',
          estimatedTokens,
        };
      }
    }

    // Queue admission with priority eviction
    if (this.activeCount >= cfg.maxConcurrent && this.queue.length >= cfg.maxQueueSize) {
      let evictIdx = -1;
      for (let i = this.queue.length - 1; i >= 0; i--) {
        if (this.queue[i]!.priority > req.priority) {
          evictIdx = i;
          break;
        }
      }
      if (evictIdx === -1) {
        this.stats.skippedQueueFull += 1;
        if (req.dedupeKey) this.localInFlightDedupe.delete(req.dedupeKey);
        return {
          executed: false,
          skippedReason: 'queue_full',
          queueWaitMs: 0,
          redisCoordinated,
          enforcementMode: redisCoordinated ? 'redis_distributed' : 'local_fallback',
          estimatedTokens,
        };
      }
      const [evicted] = this.queue.splice(evictIdx, 1);
      if (evicted) {
        clearTimeout(evicted.timer);
        evicted.rejectTimeout('queue_full');
      }
    }

    const waitResult = await new Promise<{
      admitted: boolean;
      reason?: 'queue_timeout' | 'queue_full';
      queueWaitMs: number;
    }>((resolve) => {
      if (this.activeCount < cfg.maxConcurrent && this.queue.length === 0) {
        this.activeCount += 1;
        resolve({ admitted: true, queueWaitMs: 0 });
        return;
      }

      const enqueuedAt = Date.now();
      const item: QueuedItem = {
        priority: req.priority,
        operationType: req.operationType,
        matchId: req.matchId,
        dedupeKey: req.dedupeKey,
        enqueuedAt,
        run: (queueWaitMs) => resolve({ admitted: true, queueWaitMs }),
        rejectTimeout: (reason) =>
          resolve({ admitted: false, reason, queueWaitMs: Date.now() - enqueuedAt }),
        timer: setTimeout(() => {
          const idx = this.queue.indexOf(item);
          if (idx !== -1) this.queue.splice(idx, 1);
          resolve({ admitted: false, reason: 'queue_timeout', queueWaitMs: Date.now() - enqueuedAt });
        }, cfg.maxQueueWaitMs),
      };

      this.queue.push(item);
      this.pump();
    });

    if (!waitResult.admitted) {
      if (waitResult.reason === 'queue_full') this.stats.skippedQueueFull += 1;
      else this.stats.skippedQueueTimeout += 1;
      if (req.dedupeKey) this.localInFlightDedupe.delete(req.dedupeKey);
      return {
        executed: false,
        skippedReason: waitResult.reason ?? 'queue_timeout',
        queueWaitMs: waitResult.queueWaitMs,
        redisCoordinated,
        enforcementMode: redisCoordinated ? 'redis_distributed' : 'local_fallback',
        estimatedTokens,
      };
    }

    try {
      // Acquire shared atomic RPM + TPM quota immediately before invoking the provider
      const quota = await this.acquireQuota(req.priority, estimatedTokens, requestId);
      if (!quota.admitted) {
        if (quota.reason === 'tpm_limit') this.stats.skippedTpmLimit += 1;
        else this.stats.skippedRpmLimit += 1;

        logger.warn(
          {
            priority: req.priority,
            operationType: req.operationType,
            matchId: req.matchId ?? null,
            rejectionReason: quota.reason,
            rpmRemaining: quota.rpmRemaining,
            tpmRemaining: quota.tpmRemaining,
            estimatedTokens,
            queueWaitMs: waitResult.queueWaitMs,
            enforcementMode: quota.enforcementMode,
            fallbackUsed: true,
          },
          'AI request deferred by shared RPM/TPM quota limiter'
        );

        return {
          executed: false,
          skippedReason: quota.reason ?? 'rpm_limit',
          queueWaitMs: waitResult.queueWaitMs,
          redisCoordinated: quota.enforcementMode === 'redis_distributed',
          enforcementMode: quota.enforcementMode,
          rpmRemaining: quota.rpmRemaining,
          tpmRemaining: quota.tpmRemaining,
          estimatedTokens,
        };
      }

      this.stats.executed += 1;
      const result = await fn({
        requestId,
        estimatedTokens,
        rpmRemaining: quota.rpmRemaining,
        tpmRemaining: quota.tpmRemaining,
        enforcementMode: quota.enforcementMode,
      });

      return {
        executed: true,
        queueWaitMs: waitResult.queueWaitMs,
        redisCoordinated: quota.enforcementMode === 'redis_distributed',
        enforcementMode: quota.enforcementMode,
        rpmRemaining: quota.rpmRemaining,
        tpmRemaining: quota.tpmRemaining,
        estimatedTokens,
        result,
      };
    } finally {
      if (req.dedupeKey) this.localInFlightDedupe.delete(req.dedupeKey);
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.pump();
    }
  }

  getDiagnostics() {
    const now = Date.now();
    const cfg = this.resolvedConfig();
    this.pruneLocalQuota(now, cfg.limiterWindowMs);
    const redisActive = this.getRedis() !== null && !this.degradedLogged;
    const activeRpm = this.localRpmEntries.length;
    const activeTpm = this.localTpmEntries.reduce((sum, e) => sum + e.tokens, 0);
    return {
      enforcementMode: redisActive ? 'redis_distributed' : 'local_fallback',
      redisCoordinated: redisActive,
      capSource: 'application_configured_cap',
      circuitOpen: this.localOpenUntil > now,
      openUntil: this.localOpenUntil > now ? new Date(this.localOpenUntil).toISOString() : null,
      consecutiveFailures: this.localFailures,
      errorCount: this.errorCount,
      lastErrorCategory: this.lastErrorCategory,
      lastSuccessfulAt: this.lastSuccessfulAt,
      queueDepth: this.queue.length,
      activeCount: this.activeCount,
      budgets: {
        windowMs: cfg.limiterWindowMs,
        globalRpmBudget: cfg.globalRpmBudget,
        p1RpmReservation: cfg.p1RpmReservation,
        globalTpmBudget: cfg.globalTpmBudget,
        p1TpmReservation: cfg.p1TpmReservation,
      },
      localQuotaUsage: {
        activeRpm,
        activeTpm,
        rpmRemaining: Math.max(0, cfg.globalRpmBudget - activeRpm),
        tpmRemaining: Math.max(0, cfg.globalTpmBudget - activeTpm),
      },
      stats: { ...this.stats },
    };
  }

  resetForTests(): void {
    for (const item of this.queue) {
      clearTimeout(item.timer);
    }
    this.queue = [];
    this.activeCount = 0;
    this.localInFlightDedupe.clear();
    this.localOpenUntil = 0;
    this.localFailures = 0;
    this.localLastCommentaryAt = 0;
    this.localLastProbeAt = 0;
    this.localRpmEntries = [];
    this.localTpmEntries = [];
    this.degradedLogged = false;
    this.lastSuccessfulAt = null;
    this.lastErrorCategory = null;
    this.errorCount = 0;
    this.stats = {
      executed: 0,
      skippedCircuitOpen: 0,
      skippedInterval: 0,
      skippedDuplicate: 0,
      skippedRpmLimit: 0,
      skippedTpmLimit: 0,
      skippedQueueFull: 0,
      skippedQueueTimeout: 0,
      redisErrors: 0,
    };
  }
}

export const geminiCoordinator = new AiCoordinator(
  () => pubsub.getCommandClient(),
  () => ({
    minCommentaryIntervalMs: env.AI_COMMENTARY_MIN_INTERVAL_MS,
    circuitFailureThreshold: env.AI_CIRCUIT_BREAKER_THRESHOLD,
    circuitCooldownMs: env.AI_CIRCUIT_BREAKER_COOLDOWN_MS,
    maxQueueSize: env.AI_COORDINATOR_MAX_QUEUE,
    maxQueueWaitMs: env.AI_COORDINATOR_MAX_WAIT_MS,
    maxConcurrent: 2,
    limiterWindowMs: env.GEMINI_LIMITER_WINDOW_MS,
    globalRpmBudget: env.GEMINI_GLOBAL_RPM_BUDGET,
    p1RpmReservation: env.GEMINI_P1_RPM_RESERVATION,
    globalTpmBudget: env.GEMINI_GLOBAL_TPM_BUDGET,
    p1TpmReservation: env.GEMINI_P1_TPM_RESERVATION,
    tokenSafetyMultiplier: env.GEMINI_TOKEN_SAFETY_MULTIPLIER,
    keyPrefix: `${env.AI_LIMITER_KEY_PREFIX}:gemini`,
  })
);

export const groqCoordinator = new AiCoordinator(
  () => pubsub.getCommandClient(),
  () => ({
    minCommentaryIntervalMs: env.AI_COMMENTARY_MIN_INTERVAL_MS,
    circuitFailureThreshold: env.AI_CIRCUIT_BREAKER_THRESHOLD,
    circuitCooldownMs: env.AI_CIRCUIT_BREAKER_COOLDOWN_MS,
    maxQueueSize: env.AI_COORDINATOR_MAX_QUEUE,
    maxQueueWaitMs: env.AI_COORDINATOR_MAX_WAIT_MS,
    maxConcurrent: 2,
    limiterWindowMs: env.AI_LIMITER_WINDOW_MS,
    globalRpmBudget: env.AI_GLOBAL_RPM_BUDGET,
    p1RpmReservation: env.AI_P1_RPM_RESERVATION,
    globalTpmBudget: env.AI_GLOBAL_TPM_BUDGET,
    p1TpmReservation: env.AI_P1_TPM_RESERVATION,
    tokenSafetyMultiplier: env.AI_TOKEN_SAFETY_MULTIPLIER,
    keyPrefix: `${env.AI_LIMITER_KEY_PREFIX}:groq`,
  })
);

export const aiCoordinator = groqCoordinator;
