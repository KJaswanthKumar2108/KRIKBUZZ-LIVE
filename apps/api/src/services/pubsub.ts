import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import type { WsServerEvent } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export type MatchEventListener = (event: WsServerEvent) => void;

export interface SafeRedisTargetInfo {
  protocol: string;
  host: string;
  port: string;
  tls: boolean;
  hasAuth: boolean;
}

export function getSafeRedisTargetInfo(rawUrl: string): SafeRedisTargetInfo {
  try {
    const parsed = new URL(rawUrl.trim());
    return {
      protocol: parsed.protocol.replace(':', ''),
      host: parsed.hostname || 'unknown',
      port: parsed.port || (parsed.protocol === 'rediss:' ? '6380' : '6379'),
      tls: parsed.protocol === 'rediss:',
      hasAuth: Boolean(parsed.password || parsed.username),
    };
  } catch {
    return {
      protocol: 'invalid',
      host: 'unparseable',
      port: 'unknown',
      tls: false,
      hasAuth: false,
    };
  }
}

export type RedisClientFactory = (url: string, role: 'pub' | 'sub') => Redis;

function defaultRedisFactory(url: string): Redis {
  return new Redis(url, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: true,
    connectTimeout: 10000,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
}

export class PubSubService {
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private localEmitter = new EventEmitter();
  private subscribedChannels = new Set<string>();
  private redisConnected = false;
  private pubReady = false;
  private subReady = false;
  private lastError: string | null = null;
  private lastSocketError: string | null = null;
  private configuredUrl = '';

  // In-memory rate limit fallback when Redis is unavailable
  private memoryRateLimits = new Map<string, number[]>();

  constructor(private readonly createClient: RedisClientFactory = defaultRedisFactory) {
    this.localEmitter.setMaxListeners(500);
  }

  async init(redisUrlOverride?: string): Promise<void> {
    const rawUrl = (redisUrlOverride ?? env.REDIS_URL).trim();
    this.configuredUrl = rawUrl;
    if (!rawUrl) {
      logger.warn('REDIS_URL not configured; using in-memory Pub/Sub and rate-limit fallback');
      return;
    }

    const target = getSafeRedisTargetInfo(rawUrl);
    logger.info({ redis: target }, 'Initializing Redis Pub/Sub clients');

    try {
      this.pubClient = this.createClient(rawUrl, 'pub');
      this.subClient = this.createClient(rawUrl, 'sub');

      const handleClientError = (role: 'pub' | 'sub', err: Error & { code?: string }) => {
        if (role === 'pub') this.pubReady = false;
        else this.subReady = false;
        this.redisConnected = false;
        this.lastSocketError = err.code ? `${err.code}: ${err.message}` : err.message;
        this.lastError = this.lastSocketError;
        logger.warn(
          { role, code: err.code ?? null, err: err.message, redis: target },
          'Redis client error'
        );
      };

      this.pubClient.on('error', (err) => handleClientError('pub', err as Error & { code?: string }));
      this.subClient.on('error', (err) => handleClientError('sub', err as Error & { code?: string }));

      this.pubClient.on('close', () => {
        this.pubReady = false;
        this.redisConnected = false;
      });
      this.subClient.on('close', () => {
        this.subReady = false;
        this.redisConnected = false;
      });

      this.pubClient.on('reconnecting', (delayMs: number) => {
        logger.info({ role: 'pub', delayMs, redis: target }, 'Redis publisher reconnecting');
      });
      this.subClient.on('reconnecting', (delayMs: number) => {
        logger.info({ role: 'sub', delayMs, redis: target }, 'Redis subscriber reconnecting');
      });

      this.pubClient.on('ready', () => {
        this.pubReady = true;
        this.redisConnected = this.pubReady && this.subReady;
        if (this.redisConnected) {
          this.lastError = null;
          this.lastSocketError = null;
          logger.info({ redis: target }, 'Redis Pub/Sub ready');
        }
      });
      this.subClient.on('ready', () => {
        this.subReady = true;
        this.redisConnected = this.pubReady && this.subReady;
        if (this.redisConnected) {
          this.lastError = null;
          this.lastSocketError = null;
          logger.info({ redis: target }, 'Redis Pub/Sub ready');
        }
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
      this.lastSocketError = null;
      logger.info({ redis: target }, 'Connected to Redis Pub/Sub');
    } catch (err) {
      this.pubReady = false;
      this.subReady = false;
      this.redisConnected = false;
      const connectErr = err instanceof Error ? err.message : 'Redis connection failed';
      this.lastError =
        this.lastSocketError && connectErr === 'Connection is closed.'
          ? `${connectErr} (${this.lastSocketError})`
          : connectErr;
      logger.warn(
        { err: this.lastError, redis: target },
        'Redis unavailable at startup; using in-memory Pub/Sub and rate-limit fallback'
      );
    }
  }

  getCommandClient(): Redis | null {
    if (this.pubClient && this.redisConnected) {
      return this.pubClient;
    }
    return null;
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
    if (!this.configuredUrl && !env.REDIS_URL) {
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
