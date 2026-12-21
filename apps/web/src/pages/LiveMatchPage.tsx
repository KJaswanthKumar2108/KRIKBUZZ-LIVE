import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, RefreshCw, Sparkles, User } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useMatchStore } from '../stores/matchStore';
import { wsManager } from '../services/wsManager';
import { EmptyState, Panel, SkeletonBlock, StatusPill, getBallChipStyle } from '../components/ui';

interface DetailedMatchResponse {
  match: { id: string; name: string; status: string; isDemo: boolean };
  engineState: {
    currentInnings: 1 | 2;
    innings1: {
      battingTeam: string;
      bowlingTeam: string;
      batters: Record<string, { name: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean }>;
      bowlers: Record<string, { name: string; legalBalls: number; runsConceded: number; wickets: number }>;
    };
    innings2: {
      battingTeam: string;
      bowlingTeam: string;
      batters: Record<string, { name: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean }>;
      bowlers: Record<string, { name: string; legalBalls: number; runsConceded: number; wickets: number }>;
    } | null;
  };
  matchPulse?: {
    requiredRunRate: number | null;
    ballsRemaining: number;
  };
}

export function LiveMatchPage() {
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const matchName = useMatchStore((s) => s.matchName);
  const recentBalls = useMatchStore((s) => s.recentBalls);
  const lastAppliedSeq = useMatchStore((s) => s.lastAppliedSeq);
  const lastSyncAt = useMatchStore((s) => s.lastSyncAt);
  const connectionState = useMatchStore((s) => s.connectionState);

  const { data: detail, refetch } = useQuery({
    queryKey: ['match-detail', 'demo'],
    queryFn: () => apiFetch<DetailedMatchResponse>('/api/matches/demo'),
    staleTime: 4000,
  });

  useEffect(() => {
    if (lastAppliedSeq > 0) {
      void refetch();
    }
  }, [lastAppliedSeq, refetch]);

  const activeInningsData =
    detail?.engineState.currentInnings === 2 && detail.engineState.innings2
      ? detail.engineState.innings2
      : detail?.engineState.innings1;

  const strikerStats = scoreboard?.striker ? activeInningsData?.batters[scoreboard.striker] : undefined;
  const nonStrikerStats = scoreboard?.nonStriker
    ? activeInningsData?.batters[scoreboard.nonStriker]
    : undefined;
  const bowlerStats = scoreboard?.currentBowler
    ? activeInningsData?.bowlers[scoreboard.currentBowler]
    : undefined;

  const reversedBalls = [...recentBalls].reverse();
  const latestBall = reversedBalls[0] ?? null;
  const currentOverBalls = scoreboard
    ? recentBalls.filter(
        (b) => b.innings === scoreboard.innings && b.over === Math.floor(scoreboard.legalBalls / 6)
      )
    : [];

  if (!scoreboard) {
    return (
      <div className="space-y-4">
        <Panel className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-lg font-bold text-ink-primary">{matchName}</h1>
              <p className="mt-1 text-xs text-ink-secondary">
                {connectionState === 'OFFLINE'
                  ? 'Offline — no cached scorecard available yet.'
                  : 'Waiting for authoritative scoreboard from API...'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                wsManager.stop();
                wsManager.start('demo');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-edge bg-pitch px-3.5 py-2 text-xs font-semibold text-ink-primary hover:bg-forest"
            >
              <RefreshCw className="h-3.5 w-3.5 text-boundary" aria-hidden="true" />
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
      {/* Broadcast Scoreboard Strip */}
      <Panel className="overflow-hidden shadow-xl shadow-black/30">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-pitch px-5 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <StatusPill tone="lime">DEMO T20</StatusPill>
            <h1 className="font-display text-sm font-bold text-ink-primary sm:text-base">
              {matchName}
            </h1>
          </div>
          <div className="flex items-center gap-3 text-xs text-ink-secondary tabular-nums">
            <span>
              Innings <strong className="text-ink-primary">{scoreboard.innings}</strong>
              {activeInningsData ? ` • ${activeInningsData.battingTeam}` : ''}
            </span>
            {lastSyncAt && (
              <span className="hidden sm:inline">
                • Synced {new Date(lastSyncAt).toLocaleTimeString()}
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-5 p-5 lg:grid-cols-12 lg:items-center">
          {/* Dominant Score Display */}
          <div className="lg:col-span-5">
            <div className="flex items-baseline gap-3">
              <div className="font-display text-5xl font-extrabold tracking-tight tabular-nums sm:text-6xl">
                <span className="text-boundary">{scoreboard.totalRuns}</span>
                <span className="text-ink-secondary">/</span>
                <span className={scoreboard.wickets > 0 ? 'text-coral' : 'text-ink-primary'}>
                  {scoreboard.wickets}
                </span>
              </div>
              <span className="font-display text-xl font-bold text-ink-primary tabular-nums">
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
                  Target <strong className="text-ink-primary">{scoreboard.target}</strong> (Need{' '}
                  {Math.max(0, scoreboard.target - scoreboard.totalRuns)})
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
            <Panel elevated className="p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                At the Crease
              </div>
              <div className="mt-2.5 space-y-2 text-sm tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-boundary">
                    <User className="h-3.5 w-3.5" aria-hidden="true" />
                    {scoreboard.striker}*
                  </span>
                  <span className="font-semibold text-ink-primary">
                    {strikerStats ? `${strikerStats.runs} (${strikerStats.balls})` : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-ink-secondary">
                  <span className="pl-5">{scoreboard.nonStriker}</span>
                  <span>
                    {nonStrikerStats ? `${nonStrikerStats.runs} (${nonStrikerStats.balls})` : '—'}
                  </span>
                </div>
              </div>
            </Panel>

            <Panel elevated className="p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                Bowling & This Over
              </div>
              <div className="mt-2.5 flex items-center justify-between text-sm tabular-nums">
                <span className="font-semibold text-ink-primary">{scoreboard.currentBowler}</span>
                <span className="font-semibold text-teal">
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
      </Panel>

      {/* Latest Ball Spotlight */}
      {latestBall && (
        <Panel
          className={`p-4 ${
            latestBall.wicket ? 'border-coral/45' : 'border-edge'
          }`}
        >
          <div className="flex items-start gap-3.5">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-base tabular-nums ${
                getBallChipStyle(latestBall).cls
              }`}
            >
              {getBallChipStyle(latestBall).label}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink-secondary tabular-nums">
                  <Activity className="h-3.5 w-3.5 text-boundary" aria-hidden="true" />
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
                {latestBall.commentary ?? 'Generating ball commentary...'}
              </p>
              {latestBall.commentary && (
                <div className="mt-2">
                  <StatusPill tone="teal">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    {latestBall.commentarySource === 'llm' ? 'AI Commentary' : 'Match Commentary'}
                  </StatusPill>
                </div>
              )}
            </div>
          </div>
        </Panel>
      )}

      {/* Ball-by-Ball Commentary Feed */}
      <Panel className="p-5">
        <div className="flex items-center justify-between border-b border-edge pb-3">
          <h2 className="font-display text-base font-bold text-ink-primary">
            Ball-by-Ball Commentary
          </h2>
          <span className="text-xs font-medium text-ink-secondary tabular-nums">
            {reversedBalls.length} recent deliveries
          </span>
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
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs tabular-nums ${chip.cls}`}
                  >
                    {chip.label}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink-primary">
                        {ball.bowler} → {ball.batter}
                      </span>
                      <span className="text-[11px] text-ink-secondary tabular-nums">
                        #{ball.seq}
                      </span>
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
