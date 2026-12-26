import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { Redis } from 'ioredis';
import type { WsServerEvent } from '@krikbuzz/shared';
import {
  PubSubService,
  getSafeRedisTargetInfo,
  type RedisClientFactory,
} from '../../apps/api/src/services/pubsub.js';

class MockRedisClient extends EventEmitter {
  published: Array<{ channel: string; payload: string }> = [];
  subscribed: string[] = [];
  counters = new Map<string, number>();
  connectImpl: () => Promise<void> = async () => {};
  pingImpl: () => Promise<string> = async () => 'PONG';

  async connect(): Promise<void> {
    return this.connectImpl();
  }

  async publish(channel: string, payload: string): Promise<number> {
    this.published.push({ channel, payload });
    return 1;
  }

  async subscribe(channel: string): Promise<number> {
    this.subscribed.push(channel);
    return 1;
  }

  async incr(key: string): Promise<number> {
    const next = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, next);
    return next;
  }

  async expire(_key: string, _seconds: number): Promise<number> {
    return 1;
  }

  async ttl(_key: string): Promise<number> {
    return 10;
  }

  async ping(): Promise<string> {
    return this.pingImpl();
  }

  async quit(): Promise<string> {
    return 'OK';
  }
}

describe('Redis PubSubService & Diagnostics', () => {
  it('parses Render redis:// and rediss:// URLs without exposing credentials', () => {
    const internal = getSafeRedisTargetInfo('redis://default:super-secret-password@red-abc123:6379');
    expect(internal).toEqual({
      protocol: 'redis',
      host: 'red-abc123',
      port: '6379',
      tls: false,
      hasAuth: true,
    });
    expect(JSON.stringify(internal)).not.toContain('super-secret-password');

    const external = getSafeRedisTargetInfo('rediss://red-xyz:token123@oregon-keyvalue.render.com:6379');
    expect(external).toEqual({
      protocol: 'rediss',
      host: 'oregon-keyvalue.render.com',
      port: '6379',
      tls: true,
      hasAuth: true,
    });
    expect(JSON.stringify(external)).not.toContain('token123');
  });

  it('uses separate pub and sub clients on successful connection and delivers events', async () => {
    const clients: Record<string, MockRedisClient> = {};
    const factory: RedisClientFactory = (_url, role) => {
      const client = new MockRedisClient();
      clients[role] = client;
      return client as unknown as Redis;
    };

    const service = new PubSubService(factory);
    await service.init('redis://red-local:6379');

    expect(clients.pub).toBeDefined();
    expect(clients.sub).toBeDefined();
    expect(clients.pub).not.toBe(clients.sub);

    const health = await service.getHealth();
    expect(health.configured).toBe(true);
    expect(health.connected).toBe(true);
    expect(health.mode).toBe('redis');

    const received: WsServerEvent[] = [];
    await service.subscribe('demo', (ev) => received.push(ev));
    expect(clients.sub.subscribed).toEqual(['match:demo:events']);

    const event: WsServerEvent = {
      type: 'reaction_updated',
      matchId: 'demo',
      targetType: 'match',
      targetId: 'match',
      counts: { amazing: 2 },
    };

    const mode = await service.publish('demo', event);
    expect(mode).toBe('redis');
    expect(clients.pub.published).toHaveLength(1);

    clients.sub.emit('message', 'match:demo:events', JSON.stringify(event));
    expect(received).toEqual([event]);

    await service.close();
  });

  it('preserves underlying socket error on Connection is closed and falls back to memory', async () => {
    const clients: Record<string, MockRedisClient> = {};
    const factory: RedisClientFactory = (_url, role) => {
      const client = new MockRedisClient();
      client.connectImpl = async () => {
        const sockErr = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6379'), {
          code: 'ECONNREFUSED',
        });
        client.emit('error', sockErr);
        throw new Error('Connection is closed.');
      };
      clients[role] = client;
      return client as unknown as Redis;
    };

    const service = new PubSubService(factory);
    await service.init('redis://red-unreachable:6379');

    const health = await service.getHealth();
    expect(health.configured).toBe(true);
    expect(health.connected).toBe(false);
    expect(health.mode).toBe('memory_fallback');
    expect(health.error).toContain('Connection is closed.');
    expect(health.error).toContain('ECONNREFUSED');

    const received: WsServerEvent[] = [];
    await service.subscribe('demo', (ev) => received.push(ev));
    const mode = await service.publish('demo', {
      type: 'fan_left',
      matchId: 'demo',
      onlineCount: 1,
    });
    expect(mode).toBe('memory');
    expect(received).toHaveLength(1);

    const rl = await service.checkRateLimit('chat:u1', 2, 10);
    expect(rl.backend).toBe('memory');
    expect(rl.allowed).toBe(true);

    await service.close();
  });

  it('tracks pub and sub readiness and re-subscribes channels upon reconnection', async () => {
    const clients: Record<string, MockRedisClient> = {};
    const factory: RedisClientFactory = (_url, role) => {
      const client = new MockRedisClient();
      clients[role] = client;
      return client as unknown as Redis;
    };

    const service = new PubSubService(factory);
    await service.init('redis://red-local:6379');
    await service.subscribe('demo', vi.fn());

    // Simulate disconnect of subscriber only
    clients.sub.emit('close');
    const degraded = await service.getHealth();
    expect(degraded.connected).toBe(false);
    expect(degraded.mode).toBe('memory_fallback');

    // Simulate subscriber recovering
    clients.sub.emit('ready');
    // Allow microtask queue for re-subscribe
    await Promise.resolve();

    const recovered = await service.getHealth();
    expect(recovered.connected).toBe(true);
    expect(recovered.mode).toBe('redis');
    expect(clients.sub.subscribed).toEqual(['match:demo:events', 'match:demo:events']);

    await service.close();
  });
});
