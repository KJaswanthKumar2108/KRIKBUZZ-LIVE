import { create } from 'zustand';
import type {
  ConnectionState,
  DataSource,
  MatchPulseSnapshot,
  WsBallEvent,
  WsCommentaryEvent,
  WsScoreUpdateEvent,
} from '@krikbuzz/shared';
import {
  loadMatchSnapshot,
  saveMatchSnapshot,
  type CachedBall,
  type CachedMatchSnapshot,
} from '../lib/offlineDb';

export interface ScoreboardView {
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
  partnership: {
    runs: number;
    balls: number;
    batter1: string;
    batter2: string;
  };
}

interface MatchStoreState {
  matchId: string;
  matchName: string;
  dataSource: DataSource;
  providerAttribution: string | null;
  providerAttributionUrl: string | null;
  hasBallByBall: boolean;
  connectionState: ConnectionState;
  lastAppliedSeq: number;
  lastSyncAt: string | null;
  isStaleOffline: boolean;
  scoreboard: ScoreboardView | null;
  matchPulse: MatchPulseSnapshot | null;
  recentBalls: CachedBall[];
  lastLatencyMs: number | null;
  chatTick: number;
  leaderboardTick: number;
  arenaTick: number;

  setConnectionState: (state: ConnectionState) => void;
  hydrateFromCache: (matchId: string) => Promise<number>;
  hydrateFromServer: (data: {
    matchId: string;
    matchName: string;
    dataSource?: DataSource;
    providerAttribution?: string | null;
    providerAttributionUrl?: string | null;
    hasBallByBall?: boolean;
    lastSeq: number;
    scoreboard: ScoreboardView;
    recentBalls: CachedBall[];
    matchPulse?: MatchPulseSnapshot | null;
  }) => void;
  applyBallEvent: (event: WsBallEvent) => void;
  applyScoreUpdate: (event: WsScoreUpdateEvent) => void;
  applyCommentaryEvent: (event: WsCommentaryEvent) => void;
  applyMatchPulse: (pulse: MatchPulseSnapshot) => void;
  bumpChatTick: () => void;
  bumpLeaderboardTick: () => void;
  bumpArenaTick: () => void;
}

function formatOversLocal(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function persistSnapshot(state: MatchStoreState) {
  if (!state.scoreboard) return;
  const snapshot: CachedMatchSnapshot = {
    matchId: state.matchId,
    matchName: state.matchName,
    lastAppliedSeq: state.lastAppliedSeq,
    lastSyncAt: state.lastSyncAt ?? new Date().toISOString(),
    scoreboard: state.scoreboard,
    recentBalls: state.recentBalls.slice(-40),
  };
  void saveMatchSnapshot(snapshot);
}

export const useMatchStore = create<MatchStoreState>((set, get) => ({
  matchId: 'demo',
  matchName: 'Mumbai Mavericks vs Bengaluru Blasters (Demo T20)',
  dataSource: 'SIMULATOR',
  providerAttribution: null,
  providerAttributionUrl: null,
  hasBallByBall: true,
  connectionState: navigator.onLine ? 'RECONNECTING' : 'OFFLINE',
  lastAppliedSeq: 0,
  lastSyncAt: null,
  isStaleOffline: !navigator.onLine,
  scoreboard: null,
  matchPulse: null,
  recentBalls: [],
  lastLatencyMs: null,
  chatTick: 0,
  leaderboardTick: 0,
  arenaTick: 0,

  setConnectionState: (connectionState) =>
    set({
      connectionState,
      isStaleOffline: connectionState === 'OFFLINE',
    }),

  hydrateFromCache: async (matchId) => {
    const cached = await loadMatchSnapshot(matchId);
    if (!cached) return 0;
    const currentSeq = get().lastAppliedSeq;
    // Never overwrite newer state with older cache
    if (cached.lastAppliedSeq <= currentSeq) return currentSeq;

    set({
      matchId: cached.matchId,
      matchName: cached.matchName,
      lastAppliedSeq: cached.lastAppliedSeq,
      lastSyncAt: cached.lastSyncAt,
      scoreboard: cached.scoreboard,
      recentBalls: cached.recentBalls,
      isStaleOffline: !navigator.onLine,
    });
    return cached.lastAppliedSeq;
  },

  hydrateFromServer: ({
    matchId,
    matchName,
    dataSource,
    providerAttribution,
    providerAttributionUrl,
    hasBallByBall,
    lastSeq,
    scoreboard,
    recentBalls,
    matchPulse,
  }) => {
    const currentSeq = get().lastAppliedSeq;
    const isSameMatch = get().matchId === matchId;
    if (isSameMatch && lastSeq < currentSeq) return; // Guard against stale HTTP response overwriting newer WS state

    const existingBySeq = isSameMatch
      ? new Map(get().recentBalls.map((b) => [b.seq, b]))
      : new Map<number, CachedBall>();
    for (const ball of recentBalls) {
      const prev = existingBySeq.get(ball.seq);
      existingBySeq.set(ball.seq, {
        ...ball,
        commentary: ball.commentary ?? prev?.commentary ?? null,
        commentarySource: ball.commentarySource ?? prev?.commentarySource,
      });
    }

    const merged = Array.from(existingBySeq.values())
      .sort((a, b) => a.seq - b.seq)
      .slice(-50);

    const now = new Date().toISOString();
    const currentPulse = get().matchPulse;
    const nextPulse =
      matchPulse && (!currentPulse || matchPulse.seq >= currentPulse.seq)
        ? matchPulse
        : currentPulse;

    set({
      matchId,
      matchName,
      dataSource: dataSource ?? 'SIMULATOR',
      providerAttribution: providerAttribution ?? null,
      providerAttributionUrl: providerAttributionUrl ?? null,
      hasBallByBall: hasBallByBall ?? (dataSource !== 'REAL_PROVIDER'),
      lastAppliedSeq: lastSeq,
      lastSyncAt: now,
      isStaleOffline: false,
      scoreboard,
      matchPulse: nextPulse ?? null,
      recentBalls: merged,
    });
    persistSnapshot(get());
  },

  applyScoreUpdate: (event) => {
    const state = get();
    if (event.matchId !== state.matchId) return;
    const prevSb = state.scoreboard;
    set({
      dataSource: 'REAL_PROVIDER',
      providerAttribution: event.attributionText ?? state.providerAttribution,
      providerAttributionUrl: event.attributionUrl ?? state.providerAttributionUrl,
      hasBallByBall: event.hasBallByBall,
      lastSyncAt: event.updatedAt,
      isStaleOffline: false,
      scoreboard: {
        innings: event.innings,
        totalRuns: event.totalRuns,
        wickets: event.wickets,
        legalBalls: event.legalBalls,
        overs: event.overs,
        currentRunRate: event.currentRunRate,
        target: event.target,
        striker: event.striker,
        nonStriker: event.nonStriker,
        currentBowler: event.currentBowler,
        partnership: prevSb?.partnership ?? {
          runs: 0,
          balls: 0,
          batter1: event.striker,
          batter2: event.nonStriker,
        },
      },
    });
  },

  applyBallEvent: (event) => {
    const state = get();
    if (event.matchId !== state.matchId) return;
    if (event.seq <= state.lastAppliedSeq) return; // Deduplicate

    const b = event.ball;
    const cachedBall: CachedBall = {
      seq: event.seq,
      matchId: event.matchId,
      innings: b.innings,
      over: b.over,
      ballInOver: b.ballInOver,
      batter: b.batter,
      bowler: b.bowler,
      runsBat: b.runsBat,
      extras: b.extras,
      totalRuns: b.totalRuns,
      extraType: b.extraType,
      isLegal: b.isLegal,
      wicket: b.wicket,
      wicketType: b.wicketType,
      dismissedPlayer: b.dismissedPlayer,
      commentary: b.commentary ?? null,
      commentarySource: b.commentarySource,
      committedAt: b.committedAt,
    };

    const latency =
      b.committedAt ? Math.max(0, Date.now() - new Date(b.committedAt).getTime()) : state.lastLatencyMs;

    const nextBalls = [...state.recentBalls.filter((x) => x.seq !== event.seq), cachedBall]
      .sort((a, b2) => a.seq - b2.seq)
      .slice(-50);

    const prevSb = state.scoreboard;
    const nextScoreboard: ScoreboardView | null =
      b.totalScore !== undefined && b.totalWickets !== undefined && b.legalBalls !== undefined
        ? {
            innings: b.innings,
            totalRuns: b.totalScore,
            wickets: b.totalWickets,
            legalBalls: b.legalBalls,
            overs: formatOversLocal(b.legalBalls),
            currentRunRate: b.runRate ?? prevSb?.currentRunRate ?? 0,
            target: b.target !== undefined ? b.target : (prevSb?.target ?? null),
            striker: b.striker ?? b.batter,
            nonStriker: b.nonStriker ?? prevSb?.nonStriker ?? '',
            currentBowler: b.bowler,
            partnership: prevSb?.partnership ?? {
              runs: 0,
              balls: 0,
              batter1: b.batter,
              batter2: prevSb?.nonStriker ?? '',
            },
          }
        : prevSb;

    set({
      lastAppliedSeq: event.seq,
      lastSyncAt: new Date().toISOString(),
      isStaleOffline: false,
      recentBalls: nextBalls,
      scoreboard: nextScoreboard,
      lastLatencyMs: latency,
    });
    persistSnapshot(get());
  },

  applyCommentaryEvent: (event) => {
    const state = get();
    const updated = state.recentBalls.map((b) =>
      b.seq === event.seq
        ? { ...b, commentary: event.text, commentarySource: event.source ?? 'llm' }
        : b
    );
    set({ recentBalls: updated });
    persistSnapshot(get());
  },

  applyMatchPulse: (pulse) => {
    const current = get().matchPulse;
    if (current && pulse.seq < current.seq) return;
    set({ matchPulse: pulse });
  },

  bumpChatTick: () => set((s) => ({ chatTick: s.chatTick + 1 })),
  bumpLeaderboardTick: () => set((s) => ({ leaderboardTick: s.leaderboardTick + 1 })),
  bumpArenaTick: () => set((s) => ({ arenaTick: s.arenaTick + 1 })),
}));
