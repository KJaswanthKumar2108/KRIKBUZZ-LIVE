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
  keyPrefix?: string;
}

export interface AiExecutionRequest {
  priority: AiPriority;
  operationType: string;
  matchId?: string;
  dedupeKey?: string;
}

export interface AiExecutionOutcome<T> {
  executed: boolean;
  skippedReason?: 'circuit_open' | 'interval_throttled' | 'duplicate' | 'queue_full' | 'queue_timeout';
  queueWaitMs: number;
  redisCoordinated: boolean;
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

export class AiCoordinator {
  private queue: QueuedItem[] = [];
  private activeCount = 0;
  private localInFlightDedupe = new Set<string>();
  private localOpenUntil = 0;
  private localFailures = 0;
  private localLastCommentaryAt = 0;
  private localLastProbeAt = 0;

  private stats = {
    executed: 0,
    skippedCircuitOpen: 0,
    skippedInterval: 0,
    skippedDuplicate: 0,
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
      keyPrefix: 'ai',
    })
  ) {}

  private prefix(): string {
    return this.getConfig().keyPrefix ?? 'ai';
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

    // Priority 1 (user-facing Ask/Summary) may run controlled recovery probes at most once every 3s
    if (priority === 1) {
      if (redis) {
        try {
          const acquired = await redis.set(
            `${this.prefix()}:cb:probe`,
            '1',
            'PX',
            3000,
            'NX'
          );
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
    const cfg = this.getConfig();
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
        const acquired = await redis.set(
          `${this.prefix()}:dedupe:${dedupeKey}`,
          '1',
          'PX',
          120000,
          'NX'
        );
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

  async recordFailure(httpStatus?: number, retryAfterMs?: number): Promise<void> {
    const cfg = this.getConfig();
    this.localFailures += 1;

    const shouldOpen = httpStatus === 429 || this.localFailures >= cfg.circuitFailureThreshold;
    if (!shouldOpen) return;

    const exponent = Math.max(0, this.localFailures - cfg.circuitFailureThreshold);
    const backoff = Math.min(300_000, cfg.circuitCooldownMs * Math.pow(2, Math.min(exponent, 3)));
    const jitter = Math.floor(Math.random() * 1500);
    const cooldownMs = Math.max(retryAfterMs ?? 0, backoff) + jitter;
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
    const cfg = this.getConfig();
    while (this.activeCount < cfg.maxConcurrent && this.queue.length > 0) {
      // Highest priority (lowest number) first, then FIFO
      this.queue.sort((a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt);
      const next = this.queue.shift()!;
      clearTimeout(next.timer);
      this.activeCount += 1;
      next.run(Date.now() - next.enqueuedAt);
    }
  }

  async execute<T>(
    req: AiExecutionRequest,
    fn: () => Promise<T>
  ): Promise<AiExecutionOutcome<T>> {
    const cfg = this.getConfig();

    const circuit = await this.isCircuitOpen(req.priority);
    if (circuit.open) {
      this.stats.skippedCircuitOpen += 1;
      logger.info(
        {
          priority: req.priority,
          operationType: req.operationType,
          matchId: req.matchId ?? null,
          circuitState: 'open',
          cooldownMs: Math.max(0, circuit.openUntil - Date.now()),
          redisCoordinated: circuit.redisCoordinated,
          fallbackUsed: true,
        },
        'AI request skipped because circuit breaker is open'
      );
      return {
        executed: false,
        skippedReason: 'circuit_open',
        queueWaitMs: 0,
        redisCoordinated: circuit.redisCoordinated,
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
        };
      }
    }

    // Queue admission with priority eviction
    if (this.activeCount >= cfg.maxConcurrent && this.queue.length >= cfg.maxQueueSize) {
      // Find lowest-priority item that has strictly lower priority than incoming req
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
        };
      }
      const [evicted] = this.queue.splice(evictIdx, 1);
      if (evicted) {
        clearTimeout(evicted.timer);
        evicted.rejectTimeout('queue_full');
      }
    }

    const waitResult = await new Promise<{ admitted: boolean; reason?: 'queue_timeout' | 'queue_full'; queueWaitMs: number }>((resolve) => {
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
        rejectTimeout: (reason) => resolve({ admitted: false, reason, queueWaitMs: Date.now() - enqueuedAt }),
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
      };
    }

    try {
      this.stats.executed += 1;
      const result = await fn();
      return {
        executed: true,
        queueWaitMs: waitResult.queueWaitMs,
        redisCoordinated,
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
    return {
      circuitOpen: this.localOpenUntil > now,
      openUntil: this.localOpenUntil > now ? new Date(this.localOpenUntil).toISOString() : null,
      consecutiveFailures: this.localFailures,
      queueDepth: this.queue.length,
      activeCount: this.activeCount,
      redisCoordinated: this.getRedis() !== null,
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
    this.stats = {
      executed: 0,
      skippedCircuitOpen: 0,
      skippedInterval: 0,
      skippedDuplicate: 0,
      skippedQueueFull: 0,
      skippedQueueTimeout: 0,
      redisErrors: 0,
    };
  }
}

export const aiCoordinator = new AiCoordinator();
