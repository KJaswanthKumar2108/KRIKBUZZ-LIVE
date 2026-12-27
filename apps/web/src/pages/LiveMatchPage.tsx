import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  Activity,
  ArrowUp,
  BarChart3,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Target,
  User,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useMatchStore } from '../stores/matchStore';
import { wsManager } from '../services/wsManager';
import { EmptyState, Panel, SkeletonBlock, StatusPill, getBallChipStyle } from '../components/ui';
import { MatchPulsePanel } from '../components/MatchPulsePanel';

interface DetailedMatchResponse {
  match: {
    id: string;
    name: string;
    status: string;
    isDemo: boolean;
    dataSource?: 'SIMULATOR' | 'REAL_PROVIDER';
    providerAttribution?: string | null;
    providerAttributionUrl?: string | null;
    hasBallByBall?: boolean;
  };
  engineState: {
    currentInnings: 1 | 2;
    innings1: {
      battingTeam: string;
      bowlingTeam: string;
      batters: Record<
        string,
        { name: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean }
      >;
      bowlers: Record<
        string,
        { name: string; legalBalls: number; runsConceded: number; wickets: number }
      >;
    };
    innings2: {
      battingTeam: string;
      bowlingTeam: string;
      batters: Record<
        string,
        { name: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean }
      >;
      bowlers: Record<
        string,
        { name: string; legalBalls: number; runsConceded: number; wickets: number }
      >;
    } | null;
  };
  matchPulse?: {
    requiredRunRate: number | null;
    ballsRemaining: number;
  };
}

export function LiveMatchPage() {
  const { id } = useParams<{ id?: string }>();
  const activeMatchId = id?.trim() || 'demo';
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const matchName = useMatchStore((s) => s.matchName);
  const dataSource = useMatchStore((s) => s.dataSource);
  const providerAttribution = useMatchStore((s) => s.providerAttribution);
  const providerAttributionUrl = useMatchStore((s) => s.providerAttributionUrl);
  const hasBallByBall = useMatchStore((s) => s.hasBallByBall);
  const recentBalls = useMatchStore((s) => s.recentBalls);
  const lastAppliedSeq = useMatchStore((s) => s.lastAppliedSeq);
  const lastSyncAt = useMatchStore((s) => s.lastSyncAt);
  const connectionState = useMatchStore((s) => s.connectionState);

  const feedTopRef = useRef<HTMLDivElement | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  useEffect(() => {
    wsManager.start(activeMatchId);
  }, [activeMatchId]);

  const { data: detail, refetch } = useQuery({
    queryKey: ['match-detail', activeMatchId],
    queryFn: () => apiFetch<DetailedMatchResponse>(`/api/matches/${activeMatchId}`),
    staleTime: 4000,
  });

  useEffect(() => {
    if (lastAppliedSeq > 0) {
      void refetch();
    }
  }, [lastAppliedSeq, refetch]);

  useEffect(() => {
    const onScroll = () => {
      if (!feedTopRef.current) return;
      const rect = feedTopRef.current.getBoundingClientRect();
      setShowJumpToLatest(rect.top < 80);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const activeInningsData =
    detail?.engineState.currentInnings === 2 && detail.engineState.innings2
      ? detail.engineState.innings2
      : detail?.engineState.innings1;

  const strikerStats = scoreboard?.striker
    ? activeInningsData?.batters[scoreboard.striker]
    : undefined;
  const nonStrikerStats = scoreboard?.nonStriker
    ? activeInningsData?.batters[scoreboard.nonStriker]
    : undefined;
  const bowlerStats = scoreboard?.currentBowler
    ? activeInningsData?.bowlers[scoreboard.currentBowler]
    : undefined;

  const reversedBalls = useMemo(() => [...recentBalls].reverse(), [recentBalls]);
  const latestBall = reversedBalls[0] ?? null;

  const currentOverBalls = useMemo(() => {
    if (!scoreboard) return [];
    const currentOverNum = Math.floor(scoreboard.legalBalls / 6);
    return recentBalls.filter(
      (b) => b.innings === scoreboard.innings && b.over === currentOverNum
    );
  }, [recentBalls, scoreboard]);

  if (!scoreboard) {
    return (
      <div className="space-y-4">
        <Panel className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-lg font-bold text-ink-primary">{matchName}</h1>
              <p className="mt-1 text-xs text-ink-secondary">
                {connectionState === 'OFFLINE'
                  ? 'Offline — no cached scorecard available in IndexedDB yet.'
                  : 'Connecting to live match centre API...'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                wsManager.stop();
                wsManager.start('demo');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-edge bg-pitch px-3.5 py-2 text-xs font-semibold text-ink-primary hover:bg-selected"
            >
              <RefreshCw className="h-3.5 w-3.5 text-green" aria-hidden="true" />
              Reconnect
            </button>
          </div>
        </Panel>
        <SkeletonBlock className="h-44" />
        <SkeletonBlock className="h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Broadcast Scoreboard Hero */}
      <Panel className="overflow-hidden border-t-2 border-t-green">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-pitch px-5 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <StatusPill tone={dataSource === 'REAL_PROVIDER' ? 'teal' : 'green'}>
              {dataSource === 'REAL_PROVIDER'
                ? hasBallByBall
                  ? 'LIVE • BALL-BY-BALL'
                  : 'LIVE • SCORE SNAPSHOTS'
                : 'DEMO T20'}
            </StatusPill>
            <div className="flex items-center gap-1.5 text-xs font-bold text-ink-primary">
              <span>MUM</span>
              <span className="text-ink-secondary">vs</span>
              <span>BLR</span>
            </div>
            <h1 className="font-display text-sm font-bold text-ink-primary sm:text-base">
              {matchName}
            </h1>
          </div>
          <div className="flex items-center gap-2 text-xs text-ink-secondary tabular-nums">
            <span>
              Innings <strong className="text-ink-primary">{scoreboard.innings}</strong>
              {activeInningsData ? ` • ${activeInningsData.battingTeam}` : ''}
            </span>
            {lastSyncAt && (
              <span className="hidden sm:inline">
                • Synced {new Date(lastSyncAt).toLocaleTimeString()}
              </span>
            )}
            {dataSource === 'REAL_PROVIDER' && providerAttribution && providerAttributionUrl && (
              <a
                href={providerAttributionUrl}
                target="_blank"
                rel="nofollow noreferrer"
                className="font-semibold text-teal underline hover:opacity-80"
              >
                {providerAttribution}
              </a>
            )}
          </div>
        </div>

        <div className="grid gap-5 p-5 lg:grid-cols-12 lg:items-center">
          {/* Score & Run Rates */}
          <div className="lg:col-span-5">
            <div className="flex items-baseline gap-3">
              <div className="font-display text-5xl font-extrabold tracking-tight text-ink-primary tabular-nums sm:text-6xl">
                <span>{scoreboard.totalRuns}</span>
                <span className="text-ink-secondary">/</span>
                <span className={scoreboard.wickets > 0 ? 'text-red' : 'text-ink-primary'}>
                  {scoreboard.wickets}
                </span>
              </div>
              <span className="font-display text-xl font-bold text-green tabular-nums">
                ({scoreboard.overs} ov)
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-ink-secondary tabular-nums">
              <span>
                CRR <strong className="text-teal">{scoreboard.currentRunRate.toFixed(2)}</strong>
              </span>
              {detail?.matchPulse?.requiredRunRate !== null &&
                detail?.matchPulse?.requiredRunRate !== undefined && (
                  <span>
                    RRR{' '}
                    <strong className="text-amber">
                      {detail.matchPulse.requiredRunRate.toFixed(2)}
                    </strong>
                  </span>
                )}
              {scoreboard.target !== null && (
                <span>
                  Target <strong className="text-ink-primary">{scoreboard.target}</strong> • Need{' '}
                  <strong className="text-green">
                    {Math.max(0, scoreboard.target - scoreboard.totalRuns)}
                  </strong>{' '}
                  off {detail?.matchPulse?.ballsRemaining ?? '—'}b
                </span>
              )}
              <span>
                Partnership{' '}
                <strong className="text-ink-primary">
                  {scoreboard.partnership.runs} ({scoreboard.partnership.balls})
                </strong>
              </span>
            </div>
          </div>

          {/* Batters & Bowler Panels */}
          <div className="grid gap-3 sm:grid-cols-2 lg:col-span-7">
            <Panel variant="pitch" className="p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                At the Crease
              </div>
              <div className="mt-2.5 space-y-2 text-sm tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-green">
                    <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{scoreboard.striker}*</span>
                  </span>
                  <span className="font-bold text-ink-primary">
                    {strikerStats
                      ? `${strikerStats.runs} (${strikerStats.balls})`
                      : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-ink-secondary">
                  <span className="truncate pl-5">{scoreboard.nonStriker}</span>
                  <span>
                    {nonStrikerStats
                      ? `${nonStrikerStats.runs} (${nonStrikerStats.balls})`
                      : '—'}
                  </span>
                </div>
              </div>
            </Panel>

            <Panel variant="pitch" className="p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                Bowling & This Over
              </div>
              <div className="mt-2.5 flex items-center justify-between gap-2 text-sm tabular-nums">
                <span className="truncate font-semibold text-ink-primary">
                  {scoreboard.currentBowler}
                </span>
                <span className="font-bold text-teal">
                  {bowlerStats
                    ? `${bowlerStats.wickets}/${bowlerStats.runsConceded} (${Math.floor(bowlerStats.legalBalls / 6)}.${bowlerStats.legalBalls % 6})`
                    : '—'}
                </span>
              </div>
              <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {currentOverBalls.length === 0 ? (
                  <span className="text-xs text-ink-secondary">New over about to begin</span>
                ) : (
                  currentOverBalls.map((b) => {
                    const chip = getBallChipStyle(b);
                    return (
                      <span
                        key={b.seq}
                        aria-label={chip.srText}
                        className={`inline-flex h-6 min-w-[26px] items-center justify-center rounded-md px-1.5 text-[11px] tabular-nums ${chip.cls}`}
                      >
                        {chip.label}
                      </span>
                    );
                  })
                )}
              </div>
            </Panel>
          </div>
        </div>

        {/* Quick Match Action Bar */}
        <div className="flex flex-wrap items-center gap-2 border-t border-edge bg-pitch/60 px-5 py-2.5 text-xs">
          <Link
            to="/predictions"
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-card px-3 py-1.5 font-semibold text-ink-primary transition hover:border-green/50"
          >
            <Target className="h-3.5 w-3.5 text-green" aria-hidden="true" />
            Predict Next Over
          </Link>
          <Link
            to="/companion"
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-card px-3 py-1.5 font-semibold text-ink-primary transition hover:border-teal/50"
          >
            <Sparkles className="h-3.5 w-3.5 text-teal" aria-hidden="true" />
            AI Companion
          </Link>
          <Link
            to="/chat"
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-card px-3 py-1.5 font-semibold text-ink-primary transition hover:border-green/50"
          >
            <MessageSquare className="h-3.5 w-3.5 text-green" aria-hidden="true" />
            Fan Chat
          </Link>
          <Link
            to="/analytics"
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-card px-3 py-1.5 font-semibold text-ink-primary transition hover:border-teal/50"
          >
            <BarChart3 className="h-3.5 w-3.5 text-teal" aria-hidden="true" />
            Full Scorecard
          </Link>
        </div>
      </Panel>

      {/* Latest Delivery Spotlight */}
      {latestBall && (
        <Panel className={`p-4 ${latestBall.wicket ? 'border-red/45' : ''}`}>
          <div className="flex items-start gap-3.5">
            <div
              aria-label={getBallChipStyle(latestBall).srText}
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-base tabular-nums ${
                getBallChipStyle(latestBall).cls
              }`}
            >
              {getBallChipStyle(latestBall).label}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink-secondary tabular-nums">
                  <Activity className="h-3.5 w-3.5 text-green" aria-hidden="true" />
                  <span>
                    Over {latestBall.over}.{latestBall.ballInOver} • {latestBall.bowler} to{' '}
                    <strong className="text-ink-primary">{latestBall.batter}</strong>
                  </span>
                </div>
                <span className="text-[11px] font-medium text-ink-secondary tabular-nums">
                  seq #{latestBall.seq}
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-primary">
                {latestBall.commentary ?? 'Generating delivery commentary...'}
              </p>
              {latestBall.commentary && (
                <div className="mt-2">
                  {latestBall.commentarySource === 'llm' ? (
                    <StatusPill tone="teal">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      AI Commentary
                    </StatusPill>
                  ) : (
                    <StatusPill tone="neutral">Match Feed</StatusPill>
                  )}
                </div>
              )}
            </div>
          </div>
        </Panel>
      )}

      {/* MatchPulse AI — Live Win Probability & Momentum */}
      <MatchPulsePanel />

      {/* Ball-by-Ball Commentary Timeline */}
      <div ref={feedTopRef} />
      <Panel className="p-5">
        <div className="flex items-center justify-between border-b border-edge pb-3">
          <h2 className="font-display text-base font-bold text-ink-primary">
            Ball-by-Ball Commentary
          </h2>
          <div className="flex items-center gap-2">
            {showJumpToLatest && (
              <button
                type="button"
                onClick={() => feedTopRef.current?.scrollIntoView({ behavior: 'smooth' })}
                className="inline-flex items-center gap-1 rounded-lg border border-edge bg-pitch px-2.5 py-1 text-xs font-semibold text-green hover:bg-selected"
              >
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
                Latest
              </button>
            )}
            <span className="text-xs font-medium text-ink-secondary tabular-nums">
              {reversedBalls.length} deliveries
            </span>
          </div>
        </div>

        {reversedBalls.length === 0 ? (
          <div className="pt-4">
            <EmptyState
              icon={<Activity className="h-5 w-5" />}
              title="No deliveries yet"
              description="Waiting for the next delivery from the live match stream."
            />
          </div>
        ) : (
          <div className="mt-3 divide-y divide-edge">
            {reversedBalls.map((ball) => {
              const chip = getBallChipStyle(ball);
              return (
                <div key={ball.seq} className="flex items-start gap-3 py-3 first:pt-1 last:pb-0">
                  <div className="w-11 shrink-0 pt-0.5 text-xs font-semibold text-ink-secondary tabular-nums">
                    {ball.over}.{ball.ballInOver}
                  </div>
                  <div
                    aria-label={chip.srText}
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs tabular-nums ${chip.cls}`}
                  >
                    {chip.label}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink-primary">
                        {ball.bowler} → {ball.batter}
                        <span className="ml-2 text-[11px] font-medium text-ink-secondary">
                          ({chip.srText})
                        </span>
                      </span>
                      <div className="flex items-center gap-2">
                        {ball.commentarySource === 'llm' && (
                          <span className="rounded bg-teal/10 px-1.5 py-0.5 text-[10px] font-semibold text-teal">
                            AI
                          </span>
                        )}
                        <span className="text-[11px] text-ink-secondary tabular-nums">
                          #{ball.seq}
                        </span>
                      </div>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                      {ball.commentary ?? `${ball.totalRuns} run(s) scored.`}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}
