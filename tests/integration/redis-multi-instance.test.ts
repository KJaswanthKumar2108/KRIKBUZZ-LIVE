import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import WebSocket from 'ws';
import type { WsServerEvent } from '@krikbuzz/shared';
import { PubSubService } from '../../apps/api/src/services/pubsub.js';

async function checkRedisReachable(): Promise<boolean> {
  const url = (process.env.REDIS_URL || '').trim();
  if (!url) return false;

  const client = new Redis(url, {
    lazyConnect: true,
    connectTimeout: 2000,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  client.on('error', () => {});

  try {
    await client.connect();
    const pong = await client.ping();
    return pong === 'PONG';
  } catch {
    return false;
  } finally {
    await client.quit().catch(() => {});
  }
}

const redisReachable = await checkRedisReachable();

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
    }, 10000);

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
});
