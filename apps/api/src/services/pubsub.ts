import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import type { WsServerEvent } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export type MatchEventListener = (event: WsServerEvent) => void;

class PubSubService {
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private localEmitter = new EventEmitter();
  private subscribedChannels = new Set<string>();
  private redisConnected = false;
  private pubReady = false;
  private subReady = false;
  private lastError: string | null = null;

  // In-memory rate limit fallback when Redis is unavailable
  private memoryRateLimits = new Map<string, number[]>();

  constructor() {
    this.localEmitter.setMaxListeners(500);
  }

  async init(): Promise<void> {
    if (!env.REDIS_URL) {
      logger.warn('REDIS_URL not configured; using in-memory Pub/Sub and rate-limit fallback');
      return;
    }

    try {
      this.pubClient = new Redis(env.REDIS_URL, {
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        lazyConnect: true,
        retryStrategy: (times) => Math.min(times * 500, 5000),
      });
      this.subClient = new Redis(env.REDIS_URL, {
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        lazyConnect: true,
        retryStrategy: (times) => Math.min(times * 500, 5000),
      });

      this.pubClient.on('error', (err) => {
        this.pubReady = false;
        this.redisConnected = false;
        this.lastError = err.message;
      });
      this.subClient.on('error', (err) => {
        this.subReady = false;
        this.redisConnected = false;
        this.lastError = err.message;
      });

      this.pubClient.on('close', () => {
        this.pubReady = false;
        this.redisConnected = false;
      });
      this.subClient.on('close', () => {
        this.subReady = false;
        this.redisConnected = false;
      });

      this.pubClient.on('ready', () => {
        this.pubReady = true;
        this.redisConnected = this.pubReady && this.subReady;
        if (this.redisConnected) this.lastError = null;
      });
      this.subClient.on('ready', () => {
        this.subReady = true;
        this.redisConnected = this.pubReady && this.subReady;
        if (this.redisConnected) this.lastError = null;
        for (const channel of this.subscribedChannels) {
          void this.subClient?.subscribe(channel).catch((err) => {
            logger.warn({ err, channel }, 'Redis re-subscribe failed');
          });
        }
      });

      this.subClient.on('message', (channel, message) => {
        try {
          const parsed = JSON.parse(message) as WsServerEvent;
          this.localEmitter.emit(channel, parsed);
        } catch (err) {
          logger.error({ err, channel }, 'Failed to parse Redis pub/sub message');
        }
      });

      await Promise.all([this.pubClient.connect(), this.subClient.connect()]);
      this.pubReady = true;
      this.subReady = true;
      this.redisConnected = true;
      this.lastError = null;
      logger.info('Connected to Redis Pub/Sub');
    } catch (err) {
      this.redisConnected = false;
      this.lastError = err instanceof Error ? err.message : 'Redis connection failed';
      logger.warn(
        { err: this.lastError },
        'Redis unavailable at startup; using in-memory Pub/Sub and rate-limit fallback'
      );
    }
  }

  getChannelName(matchId: string): string {
    return `match:${matchId}:events`;
  }

  async publish(matchId: string, event: WsServerEvent): Promise<'redis' | 'memory'> {
    const channel = this.getChannelName(matchId);
    if (this.pubClient && this.redisConnected) {
      try {
        await this.pubClient.publish(channel, JSON.stringify(event));
        return 'redis';
      } catch (err) {
        this.redisConnected = false;
        this.lastError = err instanceof Error ? err.message : 'Redis publish failed';
        logger.warn({ err: this.lastError }, 'Redis publish failed; falling back to local emitter');
      }
    }

    this.localEmitter.emit(channel, event);
    return 'memory';
  }

  async subscribe(matchId: string, listener: MatchEventListener): Promise<() => void> {
    const channel = this.getChannelName(matchId);
    this.localEmitter.on(channel, listener);

    if (this.subClient && this.redisConnected && !this.subscribedChannels.has(channel)) {
      try {
        await this.subClient.subscribe(channel);
        this.subscribedChannels.add(channel);
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Redis subscribe failed';
        logger.warn({ err: this.lastError, channel }, 'Redis subscribe failed');
      }
    }

    return () => {
      this.localEmitter.off(channel, listener);
    };
  }

  async checkRateLimit(
    key: string,
    maxRequests: number,
    windowSeconds: number
  ): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number; backend: 'redis' | 'memory' }> {
    if (this.pubClient && this.redisConnected) {
      try {
        const redisKey = `rl:${key}`;
        const count = await this.pubClient.incr(redisKey);
        if (count === 1) {
          await this.pubClient.expire(redisKey, windowSeconds);
        }
        const ttl = await this.pubClient.ttl(redisKey);
        return {
          allowed: count <= maxRequests,
          remaining: Math.max(0, maxRequests - count),
          retryAfterSeconds: ttl > 0 ? ttl : windowSeconds,
          backend: 'redis',
        };
      } catch {
        // Fall through to memory fallback
      }
    }

    const now = Date.now();
    const windowMs = windowSeconds * 1000;
    const timestamps = (this.memoryRateLimits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (timestamps.length >= maxRequests) {
      const oldest = timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.memoryRateLimits.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
        backend: 'memory',
      };
    }

    timestamps.push(now);
    this.memoryRateLimits.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - timestamps.length),
      retryAfterSeconds: 0,
      backend: 'memory',
    };
  }

  async getHealth(): Promise<{
    configured: boolean;
    connected: boolean;
    mode: 'redis' | 'memory_fallback';
    latencyMs?: number;
    error: string | null;
  }> {
    if (!env.REDIS_URL) {
      return {
        configured: false,
        connected: false,
        mode: 'memory_fallback',
        error: 'REDIS_URL not configured',
      };
    }

    if (this.pubClient && this.redisConnected) {
      const start = Date.now();
      try {
        await this.pubClient.ping();
        return {
          configured: true,
          connected: true,
          mode: 'redis',
          latencyMs: Date.now() - start,
          error: null,
        };
      } catch (err) {
        this.redisConnected = false;
        this.lastError = err instanceof Error ? err.message : 'Ping failed';
      }
    }

    return {
      configured: true,
      connected: false,
      mode: 'memory_fallback',
      error: this.lastError ?? 'Disconnected',
    };
  }

  async close(): Promise<void> {
    this.localEmitter.removeAllListeners();
    await Promise.allSettled([
      this.pubClient?.quit(),
      this.subClient?.quit(),
    ]);
  }
}

export const pubsub = new PubSubService();
