import {
  WsServerEventSchema,
  type ExtraType,
  type MatchPulseSnapshot,
  type WicketType,
  type WsBallEvent,
} from '@krikbuzz/shared';
import { apiFetch } from '../lib/api';
import { WS_URL } from '../lib/config';
import { type CachedBall } from '../lib/offlineDb';
import { useAuthStore } from '../stores/authStore';
import { useMatchStore } from '../stores/matchStore';

class MatchWsManager {
  private ws: WebSocket | null = null;
  private matchId = 'demo';
  private active = false;
  private reconnectTimer: number | null = null;
  private attempt = 0;
  private catchingUp = false;

  start(matchId = 'demo'): void {
    if (this.active && this.matchId === matchId) return;
    this.stop();
    this.matchId = matchId;
    this.active = true;
    this.attempt = 0;

    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);

    void this.bootstrapAndConnect();
  }

  stop(): void {
    this.active = false;
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }

  private handleOnline = () => {
    if (!this.active) return;
    this.attempt = 0;
    this.connect();
  };

  private handleOffline = () => {
    useMatchStore.getState().setConnectionState('OFFLINE');
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  };

  private async bootstrapAndConnect(): Promise<void> {
    const store = useMatchStore.getState();
    await store.hydrateFromCache(this.matchId);

    if (!navigator.onLine) {
      store.setConnectionState('OFFLINE');
      return;
    }

    try {
      const data = await apiFetch<{
        match: {
          id: string;
          name: string;
          dataSource?: 'SIMULATOR' | 'REAL_PROVIDER';
          providerAttribution?: string | null;
          providerAttributionUrl?: string | null;
          hasBallByBall?: boolean;
        };
        scoreboard: {
          innings: number;
          totalRuns: number;
          wickets: number;
          legalBalls: number;
          overs: string;
          currentRunRate: number;
          target: number | null;
          striker: string;
          nonStriker: string;
          currentBowler: string;
          partnership: { runs: number; balls: number; batter1: string; batter2: string };
          lastSeq: number;
        };
        recentBalls: Array<{
          seq: number;
          innings: number;
          overNumber: number;
          ballInOver: number;
          batter: string;
          bowler: string;
          runsBat: number;
          extras: number;
          totalRuns: number;
          extraType: string;
          isLegal: boolean;
          isWicket: boolean;
          wicketType: string;
          dismissedPlayer: string | null;
          commentaryText?: string | null;
          commentarySource?: string | null;
          createdAt: string;
        }>;
        matchPulse?: MatchPulseSnapshot | null;
      }>(`/api/matches/${this.matchId}`);

      store.hydrateFromServer({
        matchId: data.match.id,
        matchName: data.match.name,
        dataSource: data.match.dataSource,
        providerAttribution: data.match.providerAttribution,
        providerAttributionUrl: data.match.providerAttributionUrl,
        hasBallByBall: data.match.hasBallByBall,
        lastSeq: data.scoreboard.lastSeq,
        scoreboard: data.scoreboard,
        matchPulse: data.matchPulse ?? null,
        recentBalls: data.recentBalls.map((r) => ({
          seq: r.seq,
          matchId: data.match.id,
          innings: r.innings,
          over: r.overNumber,
          ballInOver: r.ballInOver,
          batter: r.batter,
          bowler: r.bowler,
          runsBat: r.runsBat,
          extras: r.extras,
          totalRuns: r.totalRuns,
          extraType: r.extraType,
          isLegal: r.isLegal,
          wicket: r.isWicket,
          wicketType: r.wicketType,
          dismissedPlayer: r.dismissedPlayer,
          commentary: r.commentaryText ?? null,
          commentarySource: r.commentarySource ?? undefined,
          committedAt: r.createdAt,
        })),
      });
    } catch {
      // Offline or transient error — proceed with cached seq
    }

    this.connect();
  }

  private connect(): void {
    if (!this.active) return;
    if (!navigator.onLine) {
      useMatchStore.getState().setConnectionState('OFFLINE');
      return;
    }

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const since = useMatchStore.getState().lastAppliedSeq;
    const token = useAuthStore.getState().token;
    useMatchStore.getState().setConnectionState(since > 0 ? 'CATCHING_UP' : 'RECONNECTING');

    const tokenQuery = token ? `&token=${encodeURIComponent(token)}` : '';
    const ws = new WebSocket(
      `${WS_URL}/ws?matchId=${encodeURIComponent(this.matchId)}&since=${since}${tokenQuery}`
    );
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      useMatchStore.getState().setConnectionState('LIVE');
    };

    ws.onmessage = (msgEvent) => {
      try {
        const raw = JSON.parse(String(msgEvent.data));
        const parsed = WsServerEventSchema.safeParse(raw);
        if (!parsed.success) return;

        const event = parsed.data;
        const store = useMatchStore.getState();

        if (event.type === 'ball') {
          if (event.seq <= store.lastAppliedSeq) return; // Deduplicate

          // Gap detection: if we missed a sequence, fetch missing balls via HTTP replay
          if (store.lastAppliedSeq > 0 && event.seq > store.lastAppliedSeq + 1) {
            void this.catchUpGap(store.lastAppliedSeq, event);
            return;
          }

          store.applyBallEvent(event);
        } else if (event.type === 'score_update') {
          store.applyScoreUpdate(event);
        } else if (event.type === 'commentary') {
          store.applyCommentaryEvent(event);
        } else if (event.type === 'matchpulse') {
          store.applyMatchPulse(event.pulse);
        } else if (event.type === 'chat') {
          store.bumpChatTick();
        } else if (event.type === 'leaderboard') {
          store.bumpLeaderboardTick();
        } else if (
          event.type === 'fan_joined' ||
          event.type === 'fan_left' ||
          event.type === 'reaction_updated' ||
          event.type === 'poll_created' ||
          event.type === 'poll_vote_updated' ||
          event.type === 'poll_closed' ||
          event.type === 'fan_activity' ||
          event.type === 'fan_badge_awarded'
        ) {
          store.bumpArenaTick();
        }
      } catch {
        // Ignore malformed frames safely
      }
    };

    ws.onclose = () => {
      this.ws = null;
      if (!this.active) return;
      if (!navigator.onLine) {
        useMatchStore.getState().setConnectionState('OFFLINE');
        return;
      }
      useMatchStore.getState().setConnectionState('RECONNECTING');
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  private async catchUpGap(sinceSeq: number, triggeringEvent: WsBallEvent): Promise<void> {
    if (this.catchingUp) return;
    this.catchingUp = true;
    const store = useMatchStore.getState();
    store.setConnectionState('CATCHING_UP');

    try {
      const res = await apiFetch<{ balls: CachedBall[] }>(
        `/api/matches/${this.matchId}/balls?since=${sinceSeq}`
      );
      for (const b of res.balls) {
        store.applyBallEvent({
          type: 'ball',
          seq: b.seq,
          matchId: this.matchId,
          ball: {
            innings: b.innings,
            over: b.over,
            ballInOver: b.ballInOver,
            batter: b.batter,
            bowler: b.bowler,
            runsBat: b.runsBat,
            extras: b.extras,
            totalRuns: b.totalRuns,
            extraType: b.extraType as ExtraType | undefined,
            isLegal: b.isLegal,
            wicket: b.wicket,
            wicketType: b.wicketType as WicketType | undefined,
            dismissedPlayer: b.dismissedPlayer,
            commentary: b.commentary ?? null,
            commentarySource: b.commentarySource as 'llm' | 'fallback' | 'pending' | undefined,
            committedAt: b.committedAt,
          },
        });
      }
      store.applyBallEvent(triggeringEvent);
      store.setConnectionState('LIVE');
    } catch {
      store.applyBallEvent(triggeringEvent);
    } finally {
      this.catchingUp = false;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    const base = Math.min(30000, 500 * Math.pow(1.6, this.attempt));
    const jitter = Math.random() * 400;
    this.attempt += 1;

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, base + jitter);
  }
}

export const wsManager = new MatchWsManager();
