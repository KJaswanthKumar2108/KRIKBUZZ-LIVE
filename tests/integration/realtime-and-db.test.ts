import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import type { WsBallEvent, WsMatchPulseEvent } from '@krikbuzz/shared';
import { buildServer } from '../../apps/api/src/server.js';
import { runMigrations } from '../../apps/api/src/database/migrate.js';
import { ensureDemoMatchAndAdmin } from '../../apps/api/src/database/seed.js';
import { pool } from '../../apps/api/src/database/client.js';
import { pubsub } from '../../apps/api/src/services/pubsub.js';
import { commitDelivery } from '../../apps/api/src/simulator/demo-simulator.js';

describe('Realtime WebSocket Replay & DB Integration Tests', () => {
  let app: Awaited<ReturnType<typeof buildServer>>['app'];
  let wsServer: Awaited<ReturnType<typeof buildServer>>['wsServer'];
  let baseWsUrl = '';

  beforeAll(async () => {
    await runMigrations();
    await ensureDemoMatchAndAdmin();
    await pubsub.init();
    const built = await buildServer();
    app = built.app;
    wsServer = built.wsServer;
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const port = new URL(address).port;
    baseWsUrl = `ws://127.0.0.1:${port}/ws`;
  });

  afterAll(async () => {
    await wsServer?.close();
    await app?.close();
    await pubsub.close();
    await pool.end();
  });

  it('delivers gap-free ordered replay and buffers live balls during reconnect race', async () => {
    // Commit 2 baseline balls
    const b1 = await commitDelivery('demo', {
      runsBat: 1,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    const b2 = await commitDelivery('demo', {
      runsBat: 4,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });
    expect(b2.seq).toBe(b1.seq + 1);

    // Client disconnects at b1.seq, then b3 is committed while disconnected
    const b3 = await commitDelivery('demo', {
      runsBat: 6,
      extras: 0,
      extraType: 'none',
      wicket: false,
      wicketType: 'none',
    });

    // Reconnect with since = b1.seq and simultaneously commit b4 during replay window
    const receivedSeqs: number[] = [];
    let receivedPulse: WsMatchPulseEvent | null = null;
    const ws = new WebSocket(`${baseWsUrl}?matchId=demo&since=${b1.seq}`);

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('WS replay timeout')), 5000);
      ws.on('open', () => {
        // Trigger a live ball right as replay begins
        void commitDelivery('demo', {
          runsBat: 2,
          extras: 0,
          extraType: 'none',
          wicket: false,
          wicketType: 'none',
        });
      });
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as WsBallEvent | WsMatchPulseEvent;
        if (msg.type === 'ball') {
          receivedSeqs.push(msg.seq);
        } else if (msg.type === 'matchpulse') {
          receivedPulse = msg;
        }
        if (receivedSeqs.length >= 3 && receivedPulse) {
          clearTimeout(timeout);
          resolve();
        }
      });
      ws.on('error', reject);
    });

    ws.close();

    // Must contain b2.seq, b3.seq, b4.seq in strict ascending order with zero duplicates
    expect(receivedSeqs).toEqual([b2.seq, b3.seq, b3.seq + 1]);
    expect(receivedPulse).not.toBeNull();
    expect(
      receivedPulse!.pulse.winProbability.battingTeamPct +
        receivedPulse!.pulse.winProbability.bowlingTeamPct
    ).toBe(100);
  });

  it('isolates WebSocket rooms by matchId for Fan Arena events', async () => {
    const demoEvents: string[] = [];
    const ws = new WebSocket(`${baseWsUrl}?matchId=demo&since=999999`);

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('WS room test timeout')), 5000);
      ws.on('open', async () => {
        // Publish to another room first (must NOT arrive on demo socket)
        await pubsub.publish('other-match', {
          type: 'reaction_updated',
          matchId: 'other-match',
          targetType: 'match',
          targetId: 'match',
          counts: { amazing: 99 },
        });
        // Publish to demo room
        await pubsub.publish('demo', {
          type: 'reaction_updated',
          matchId: 'demo',
          targetType: 'match',
          targetId: 'match',
          counts: { amazing: 1 },
        });
      });
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; matchId?: string };
        if (msg.type === 'reaction_updated') {
          demoEvents.push(msg.matchId ?? '');
          clearTimeout(timeout);
          resolve();
        }
      });
      ws.on('error', reject);
    });

    ws.close();
    expect(demoEvents).toEqual(['demo']);
  });

  it('recovers demo simulator advisory lock after an overlapping instance releases it', async () => {
    const { pool } = await import('../../apps/api/src/database/client.js');
    const { demoSimulator } = await import('../../apps/api/src/simulator/demo-simulator.js');

    const holder = await pool.connect();
    try {
      const lockRes = await holder.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock(928374651) AS acquired'
      );
      expect(lockRes.rows[0]?.acquired).toBe(true);

      await demoSimulator.start();
      expect(demoSimulator.getStatus().hasAdvisoryLock).toBe(false);
      expect(demoSimulator.getStatus().running).toBe(false);

      // Simulate old instance releasing lock on shutdown
      await holder.query('SELECT pg_advisory_unlock(928374651)');
      await (demoSimulator as unknown as { tryAcquireAndRun: () => Promise<void> }).tryAcquireAndRun();

      expect(demoSimulator.getStatus().hasAdvisoryLock).toBe(true);
      expect(demoSimulator.getStatus().running).toBe(true);
    } finally {
      await demoSimulator.stop();
      await holder.query('SELECT pg_advisory_unlock(928374651)').catch(() => {});
      holder.release();
    }
  });
});
