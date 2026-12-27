import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import WebSocket from 'ws';
import type { WsServerEvent } from '@krikbuzz/shared';
import { env } from '../../apps/api/src/config/env.js';
import { getSafeRedisTargetInfo, PubSubService } from '../../apps/api/src/services/pubsub.js';
import { AiCoordinator } from '../../apps/api/src/services/ai-coordinator.js';

async function checkRedisReachable(): Promise<{ reachable: boolean; reason?: string }> {
  const url = (process.env.REDIS_URL || env.REDIS_URL || '').trim();
  if (!url) {
    return { reachable: false, reason: 'REDIS_URL is not configured' };
  }

  const target = getSafeRedisTargetInfo(url);
  const client = new Redis(url, {
    lazyConnect: true,
    connectTimeout: 10000,
    enableReadyCheck: true,
    maxRetriesPerRequest: 2,
    retryStrategy: () => null,
  });

  let lastSocketError: string | null = null;
  client.on('error', (err: Error & { code?: string }) => {
    lastSocketError = err.code ? `${err.code}: ${err.message}` : err.message;
  });

  try {
    await client.connect();
    const pong = await client.ping();
    if (pong === 'PONG') {
      return { reachable: true };
    }
    return {
      reachable: false,
      reason: `Unexpected PING response from ${target.protocol}://${target.host}:${target.port}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connection failed';
    const detail = lastSocketError && msg === 'Connection is closed.' ? `${msg} (${lastSocketError})` : msg;
    return {
      reachable: false,
      reason: `${target.protocol}://${target.host}:${target.port} -> ${detail}`,
    };
  } finally {
    await client.quit().catch(() => {});
  }
}

const preflight = await checkRedisReachable();
if (!preflight.reachable) {
  console.warn(`[G1 Redis Multi-Instance] Skipping external Redis tests: ${preflight.reason}`);
}
const redisReachable = preflight.reachable;

function spawnApiInstance(): Promise<{
  proc: ChildProcess;
  wsUrl: string;
  sendCommand: (cmd: { type: 'publish'; matchId: string; event: WsServerEvent }) => void;
  close: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const runnerScript = `
      import { buildServer } from './apps/api/src/server.ts';
      import { pubsub } from './apps/api/src/services/pubsub.ts';
      import { pool } from './apps/api/src/database/client.ts';

      await pubsub.init();
      const health = await pubsub.getHealth();
      if (!health.connected || health.mode !== 'redis') {
        throw new Error('Redis not connected: ' + JSON.stringify(health));
      }
      const { app, wsServer } = await buildServer();
      const addr = await app.listen({ port: 0, host: '127.0.0.1' });
      const port = new URL(addr).port;
      process.send({ type: 'ready', port });

      process.on('message', async (msg) => {
        if (msg?.type === 'publish') {
          const mode = await pubsub.publish(msg.matchId, msg.event);
          process.send({ type: 'published', mode });
        } else if (msg?.type === 'shutdown') {
          await wsServer.close();
          await app.close();
          await pubsub.close();
          await pool.end();
          process.exit(0);
        }
      });
    `;

    const proc = spawn(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', runnerScript],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NODE_ENV: 'test',
          SIMULATOR_ENABLED: 'false',
        },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      }
    );

    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('Timed out waiting for spawned API instance'));
    }, 15000);

    proc.on('message', (msg: { type?: string; port?: string }) => {
      if (msg?.type === 'ready' && msg.port) {
        clearTimeout(timer);
        resolve({
          proc,
          wsUrl: `ws://127.0.0.1:${msg.port}/ws`,
          sendCommand: (cmd) => proc.send(cmd),
          close: () =>
            new Promise<void>((res) => {
              const killTimer = setTimeout(() => {
                proc.kill();
                res();
              }, 3000);
              proc.once('exit', () => {
                clearTimeout(killTimer);
                res();
              });
              proc.send({ type: 'shutdown' });
            }),
        });
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`Spawned API instance exited early with code ${code}`));
      }
    });
  });
}

describe.skipIf(!redisReachable)('G1: Redis Pub/Sub Multi-Instance Verification', () => {
  beforeAll(() => {
    if (!redisReachable) {
      throw new Error('REDIS_URL is not reachable');
    }
  });

  afterAll(() => {
    // Individual tests clean up their own Redis clients and child processes
  });

  it('delivers unique bidirectional events exactly once across two independent PubSubService instances', async () => {
    const instanceA = new PubSubService();
    const instanceB = new PubSubService();
    const channelForward = `g1-fwd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const channelReverse = `g1-rev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    let unsubA: (() => void) | null = null;
    let unsubB: (() => void) | null = null;

    try {
      await Promise.all([instanceA.init(), instanceB.init()]);
      const [healthA, healthB] = await Promise.all([instanceA.getHealth(), instanceB.getHealth()]);

      expect(healthA.connected).toBe(true);
      expect(healthA.mode).toBe('redis');
      expect(healthB.connected).toBe(true);
      expect(healthB.mode).toBe('redis');

      const receivedByB: WsServerEvent[] = [];
      const receivedByA: WsServerEvent[] = [];

      unsubB = await instanceB.subscribe(channelForward, (ev) => receivedByB.push(ev));
      unsubA = await instanceA.subscribe(channelReverse, (ev) => receivedByA.push(ev));

      const forwardEvent: WsServerEvent = {
        type: 'reaction_updated',
        matchId: channelForward,
        targetType: 'match',
        targetId: `fwd-${Date.now()}`,
        counts: { amazing: 1 },
      };

      const startFwd = Date.now();
      const fwdMode = await instanceA.publish(channelForward, forwardEvent);
      expect(fwdMode).toBe('redis');

      await new Promise<void>((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error('Timeout waiting for B to receive event')), 2000);
        const check = setInterval(() => {
          if (receivedByB.length > 0) {
            clearTimeout(deadline);
            clearInterval(check);
            resolve();
          }
        }, 10);
      });
      const fwdLatencyMs = Date.now() - startFwd;
      expect(fwdLatencyMs).toBeLessThan(2000);

      // Wait briefly to confirm no duplicate delivery
      await new Promise((r) => setTimeout(r, 200));
      expect(receivedByB).toHaveLength(1);
      expect(receivedByB[0]).toEqual(forwardEvent);

      // Bidirectional reply from B -> A
      const reverseEvent: WsServerEvent = {
        type: 'reaction_updated',
        matchId: channelReverse,
        targetType: 'match',
        targetId: `rev-${Date.now()}`,
        counts: { support: 1 },
      };
      const revMode = await instanceB.publish(channelReverse, reverseEvent);
      expect(revMode).toBe('redis');

      await new Promise<void>((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error('Timeout waiting for A to receive reply')), 2000);
        const check = setInterval(() => {
          if (receivedByA.length > 0) {
            clearTimeout(deadline);
            clearInterval(check);
            resolve();
          }
        }, 10);
      });

      await new Promise((r) => setTimeout(r, 200));
      expect(receivedByA).toHaveLength(1);
      expect(receivedByA[0]).toEqual(reverseEvent);
    } finally {
      unsubA?.();
      unsubB?.();
      await Promise.allSettled([instanceA.close(), instanceB.close()]);
    }
  });

  it('broadcasts a Redis Pub/Sub event from API Process A to a WebSocket client on API Process B', async () => {
    const procA = await spawnApiInstance();
    const procB = await spawnApiInstance();
    const isolatedMatchId = `g1-ws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let ws: WebSocket | null = null;

    try {
      ws = new WebSocket(`${procB.wsUrl}?matchId=${isolatedMatchId}&since=0`);
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('WS connect timeout')), 3000);
        ws!.once('open', () => {
          clearTimeout(t);
          resolve();
        });
        ws!.once('error', reject);
      });

      // Allow subscription registration on Process B
      await new Promise((r) => setTimeout(r, 150));

      const received: WsServerEvent[] = [];
      ws.on('message', (raw) => {
        received.push(JSON.parse(raw.toString()) as WsServerEvent);
      });

      const testEvent: WsServerEvent = {
        type: 'reaction_updated',
        matchId: isolatedMatchId,
        targetType: 'match',
        targetId: `ws-cross-${Date.now()}`,
        counts: { fire: 1 },
      };

      procA.sendCommand({ type: 'publish', matchId: isolatedMatchId, event: testEvent });

      await new Promise<void>((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error('Timeout waiting for WS broadcast from Process A')), 2000);
        const check = setInterval(() => {
          if (received.some((e) => e.type === 'reaction_updated' && e.targetId === testEvent.targetId)) {
            clearTimeout(deadline);
            clearInterval(check);
            resolve();
          }
        }, 10);
      });

      await new Promise((r) => setTimeout(r, 200));
      const matching = received.filter(
        (e) => e.type === 'reaction_updated' && e.targetId === testEvent.targetId
      );
      expect(matching).toHaveLength(1);
    } finally {
      ws?.close();
      await Promise.allSettled([procA.close(), procB.close()]);
    }
  });

  it('shares AI circuit breaker and commentary interval gate across two independent AiCoordinator instances via Redis', async () => {
    const pubSubA = new PubSubService();
    const pubSubB = new PubSubService();
    const keyPrefix = `ai-g1-${Date.now()}`;

    try {
      await Promise.all([pubSubA.init(), pubSubB.init()]);
      const cfg = () => ({
        minCommentaryIntervalMs: 15000,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 20000,
        maxQueueSize: 5,
        maxQueueWaitMs: 2000,
        maxConcurrent: 2,
        keyPrefix,
      });
      const coordA = new AiCoordinator(() => pubSubA.getCommandClient(), cfg);
      const coordB = new AiCoordinator(() => pubSubB.getCommandClient(), cfg);

      // Interval gate: A claims slot, B must be throttled via Redis
      const resA = await coordA.execute({ priority: 2, operationType: 'commentary' }, async () => 'ok');
      const resB = await coordB.execute({ priority: 2, operationType: 'commentary' }, async () => 'blocked');
      expect(resA.executed).toBe(true);
      expect(resA.redisCoordinated).toBe(true);
      expect(resB.executed).toBe(false);
      expect(resB.skippedReason).toBe('interval_throttled');

      // Circuit breaker: A records 429, B sees circuit_open via Redis
      await coordA.recordFailure(429, 10000);
      const blockedByCb = await coordB.execute({ priority: 2, operationType: 'commentary' }, async () => 'blocked');
      expect(blockedByCb.executed).toBe(false);
      expect(blockedByCb.skippedReason).toBe('circuit_open');
    } finally {
      await Promise.allSettled([pubSubA.close(), pubSubB.close()]);
    }
  });

  it('enforces shared global RPM/TPM limits and Priority 1 reservation across two independent AiCoordinator instances', async () => {
    const pubSubA = new PubSubService();
    const pubSubB = new PubSubService();
    const keyPrefix = `ai-quota-${Date.now()}`;

    try {
      await Promise.all([pubSubA.init(), pubSubB.init()]);
      const cfg = () => ({
        minCommentaryIntervalMs: 0,
        circuitFailureThreshold: 2,
        circuitCooldownMs: 20000,
        maxQueueSize: 12,
        maxQueueWaitMs: 2000,
        maxConcurrent: 4,
        limiterWindowMs: 60000,
        globalRpmBudget: 6,
        p1RpmReservation: 3,
        globalTpmBudget: 6000,
        p1TpmReservation: 3000,
        keyPrefix,
      });

      const coordA = new AiCoordinator(() => pubSubA.getCommandClient(), cfg);
      const coordB = new AiCoordinator(() => pubSubB.getCommandClient(), cfg);

      // Coordinator A uses 2 Priority 2 slots, Coordinator B uses 1 Priority 2 slot (= 3 unreserved max)
      const rA1 = await coordA.execute({ priority: 2, operationType: 'innings_summary', estimatedTokens: 500 }, async () => 'ok');
      const rA2 = await coordA.execute({ priority: 2, operationType: 'innings_summary', estimatedTokens: 500 }, async () => 'ok');
      const rB1 = await coordB.execute({ priority: 2, operationType: 'innings_summary', estimatedTokens: 500 }, async () => 'ok');
      expect(rA1.executed && rA1.enforcementMode === 'redis_distributed').toBe(true);
      expect(rA2.executed).toBe(true);
      expect(rB1.executed).toBe(true);

      // 4th Priority 2 on Coordinator B must be rejected across instances
      const rB2Blocked = await coordB.execute({ priority: 2, operationType: 'innings_summary', estimatedTokens: 500 }, async () => 'no');
      expect(rB2Blocked.executed).toBe(false);
      expect(rB2Blocked.skippedReason).toBe('rpm_limit');

      // Priority 1 on Coordinator A & B can still use all 3 reserved slots
      const p1A = await coordA.execute({ priority: 1, operationType: 'companion', estimatedTokens: 800 }, async () => 'p1');
      const p1B1 = await coordB.execute({ priority: 1, operationType: 'companion', estimatedTokens: 800 }, async () => 'p1');
      const p1B2 = await coordB.execute({ priority: 1, operationType: 'companion', estimatedTokens: 800 }, async () => 'p1');
      expect(p1A.executed && p1B1.executed && p1B2.executed).toBe(true);

      // 7th overall request across instances is rejected
      const overGlobal = await coordA.execute({ priority: 1, operationType: 'companion', estimatedTokens: 200 }, async () => 'over');
      expect(overGlobal.executed).toBe(false);
      expect(overGlobal.skippedReason).toBe('rpm_limit');
    } finally {
      await Promise.allSettled([pubSubA.close(), pubSubB.close()]);
    }
  });
});
