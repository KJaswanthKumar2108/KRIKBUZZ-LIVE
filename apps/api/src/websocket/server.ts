import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { ExtraType, WicketType, WsBallEvent, WsServerEvent } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { db } from '../database/client.js';
import { balls, commentary } from '../database/schema.js';
import { pubsub } from '../services/pubsub.js';
import { getMatchPulseForMatch } from '../modules/matches/pulse-service.js';
import { verifyJwt } from '../middleware/auth.js';
import { logger } from '../utils/logger.js';

interface TrackedSocket {
  ws: WebSocket;
  matchId: string;
  userId: string | null;
  userName: string | null;
  isAlive: boolean;
  unsubscribe: (() => void) | null;
}

const MAX_BUFFERED_BYTES = 2 * 1024 * 1024; // 2 MB backpressure limit

export class MatchWebSocketServer {
  private wss: WebSocketServer;
  private clients = new Set<TrackedSocket>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(httpServer: HttpServer) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

    httpServer.on('upgrade', (request, socket, head) => {
      const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      if (!this.isOriginAllowed(request)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.wss.emit('connection', ws, request);
      });
    });

    this.wss.on('connection', (ws, request) => {
      void this.handleConnection(ws, request);
    });

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.clients) {
        if (!client.isAlive) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }, 25000);
  }

  private isOriginAllowed(request: IncomingMessage): boolean {
    if (env.NODE_ENV !== 'production') return true;
    const origin = request.headers.origin?.trim().replace(/\/$/, '');
    if (!origin) return true; // Allow non-browser / load-test clients
    const allowed = env.FRONTEND_ORIGIN.split(',')
      .map((s) => s.trim().replace(/\/$/, ''))
      .filter(Boolean);
    return allowed.includes('*') || allowed.includes(origin);
  }

  private safeSend(ws: WebSocket, event: WsServerEvent): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      logger.warn({ bufferedAmount: ws.bufferedAmount }, 'Closing slow WebSocket client');
      ws.close(1008, 'Slow consumer backpressure limit exceeded');
      return false;
    }
    ws.send(JSON.stringify(event));
    return true;
  }

  private async handleConnection(ws: WebSocket, request: IncomingMessage): Promise<void> {
    const url = new URL(request.url ?? '/ws', `http://${request.headers.host ?? 'localhost'}`);
    const matchId = url.searchParams.get('matchId')?.trim() || 'demo';
    const sinceRaw = Number(url.searchParams.get('since') ?? '0');
    const since = Number.isFinite(sinceRaw) && sinceRaw >= 0 ? Math.floor(sinceRaw) : 0;
    const tokenParam = url.searchParams.get('token')?.trim();
    const authUser = tokenParam ? verifyJwt(tokenParam) : null;

    const tracked: TrackedSocket = {
      ws,
      matchId,
      userId: authUser?.id ?? null,
      userName: authUser?.name ?? null,
      isAlive: true,
      unsubscribe: null,
    };
    this.clients.add(tracked);

    if (authUser) {
      void pubsub.publish(matchId, {
        type: 'fan_joined',
        matchId,
        userName: authUser.name,
        onlineCount: this.getMatchConnectionCount(matchId),
      });
    }

    ws.on('pong', () => {
      tracked.isAlive = true;
    });

    ws.on('message', (data) => {
      // Validate client messages (e.g., ping)
      try {
        const text = data.toString();
        if (text.length > 1024) {
          ws.close(1009, 'Message too large');
          return;
        }
        const msg = JSON.parse(text) as { type?: string };
        if (msg.type === 'ping' && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // Ignore malformed client frames safely
      }
    });

    let replaying = true;
    let cursorSeq = since;
    const liveBuffer: WsServerEvent[] = [];

    const deliverEvent = (event: WsServerEvent) => {
      if (event.type === 'ball') {
        if (event.seq <= cursorSeq) return; // Deduplicate
        cursorSeq = event.seq;
      }
      this.safeSend(ws, event);
    };

    // STEP 1 & 2: Subscribe to live match channel FIRST and buffer events during replay
    const unsubscribe = await pubsub.subscribe(matchId, (event) => {
      if (replaying) {
        liveBuffer.push(event);
      } else {
        deliverEvent(event);
      }
    });
    tracked.unsubscribe = unsubscribe;

    ws.on('close', () => {
      tracked.unsubscribe?.();
      this.clients.delete(tracked);
      if (tracked.userId) {
        void pubsub.publish(matchId, {
          type: 'fan_left',
          matchId,
          onlineCount: this.getMatchConnectionCount(matchId),
        });
      }
    });

    ws.on('error', (err) => {
      logger.debug({ err }, 'WebSocket client error');
      tracked.unsubscribe?.();
      this.clients.delete(tracked);
    });

    try {
      // STEP 3: Query PostgreSQL for all historical balls with seq > since
      const rows = await db
        .select({
          seq: balls.seq,
          matchId: balls.matchId,
          innings: balls.innings,
          overNumber: balls.overNumber,
          ballInOver: balls.ballInOver,
          batter: balls.batter,
          bowler: balls.bowler,
          runsBat: balls.runsBat,
          extras: balls.extras,
          totalRuns: balls.totalRuns,
          extraType: balls.extraType,
          isLegal: balls.isLegal,
          isWicket: balls.isWicket,
          wicketType: balls.wicketType,
          dismissedPlayer: balls.dismissedPlayer,
          commentaryStatus: balls.commentaryStatus,
          createdAt: balls.createdAt,
          commentaryText: commentary.text,
          commentarySource: commentary.source,
        })
        .from(balls)
        .leftJoin(
          commentary,
          and(eq(commentary.matchId, balls.matchId), eq(commentary.ballSeq, balls.seq))
        )
        .where(and(eq(balls.matchId, matchId), gt(balls.seq, since)))
        .orderBy(asc(balls.seq));

      // STEP 4: Deliver historical replay in strict ascending order
      for (const row of rows) {
        if (ws.readyState !== WebSocket.OPEN) break;
        const ballEvent: WsBallEvent = {
          type: 'ball',
          seq: row.seq,
          matchId: row.matchId,
          ball: {
            innings: row.innings,
            over: row.overNumber,
            ballInOver: row.ballInOver,
            batter: row.batter,
            bowler: row.bowler,
            runsBat: row.runsBat,
            extras: row.extras,
            totalRuns: row.totalRuns,
            extraType: row.extraType as ExtraType,
            isLegal: row.isLegal,
            wicket: row.isWicket,
            wicketType: row.wicketType as WicketType,
            dismissedPlayer: row.dismissedPlayer,
            commentary: row.commentaryText ?? null,
            commentarySource:
              (row.commentarySource as 'llm' | 'fallback' | undefined) ?? 'pending',
            committedAt: row.createdAt.toISOString(),
          },
        };
        deliverEvent(ballEvent);
      }

      // STEP 5: Flush buffered live events, removing any already delivered during replay
      for (const buffered of liveBuffer) {
        if (ws.readyState !== WebSocket.OPEN) break;
        deliverEvent(buffered);
      }
      liveBuffer.length = 0;

      // STEP 6: Switch to direct live delivery
      replaying = false;

      // STEP 7: Send latest committed MatchPulse snapshot so reconnecting clients recover immediately
      if (ws.readyState === WebSocket.OPEN) {
        const latestPulse = await getMatchPulseForMatch(matchId);
        if (latestPulse && ws.readyState === WebSocket.OPEN) {
          this.safeSend(ws, {
            type: 'matchpulse',
            matchId,
            seq: latestPulse.seq,
            pulse: latestPulse,
          });
        }
      }
    } catch (err) {
      logger.error({ err, matchId, since }, 'Failed during WebSocket replay');
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'Replay failed');
      }
    }
  }

  getActiveConnectionCount(): number {
    return this.clients.size;
  }

  getMatchConnectionCount(matchId: string): number {
    let count = 0;
    for (const c of this.clients) {
      if (c.matchId === matchId) count += 1;
    }
    return count;
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.clients) {
      client.unsubscribe?.();
      client.ws.close(1001, 'Server shutting down');
    }
    this.clients.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
