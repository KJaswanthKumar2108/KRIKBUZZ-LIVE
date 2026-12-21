import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Sparkles, User, Activity } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useMatchStore } from '../stores/matchStore';
import { type CachedBall } from '../lib/offlineDb';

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
}

function ballBadge(ball: CachedBall) {
  if (ball.wicket) {
    return { label: 'W', cls: 'bg-rose-500 text-white' };
  }
  if (ball.extraType === 'wide') {
    return { label: `${ball.totalRuns}wd`, cls: 'bg-amber-500/20 text-amber-300 border border-amber-500/40' };
  }
  if (ball.extraType === 'no_ball') {
    return { label: `${ball.totalRuns}nb`, cls: 'bg-amber-500/20 text-amber-300 border border-amber-500/40' };
  }
  if (ball.runsBat === 6) {
    return { label: '6', cls: 'bg-lime-400 text-slate-950 font-extrabold' };
  }
  if (ball.runsBat === 4) {
    return { label: '4', cls: 'bg-emerald-400 text-slate-950 font-extrabold' };
  }
  return { label: String(ball.totalRuns), cls: 'bg-slate-800 text-slate-200' };
}

export function LiveMatchPage() {
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const matchName = useMatchStore((s) => s.matchName);
  const recentBalls = useMatchStore((s) => s.recentBalls);
  const lastAppliedSeq = useMatchStore((s) => s.lastAppliedSeq);
  const lastSyncAt = useMatchStore((s) => s.lastSyncAt);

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
        <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-[#0E1525]" />
        <div className="h-64 animate-pulse rounded-2xl border border-slate-800 bg-[#0E1525]" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Main Scoreboard Hero */}
      <section className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded bg-lime-400/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-lime-300">
                Demo T20
              </span>
              <span className="text-xs text-slate-400">
                Innings {scoreboard.innings} {activeInningsData ? `• ${activeInningsData.battingTeam}` : ''}
              </span>
            </div>
            <h1 className="mt-1 font-display text-lg font-bold text-white sm:text-xl">
              {matchName}
            </h1>
          </div>
          {lastSyncAt && (
            <span className="text-[11px] text-slate-400">
              Synced {new Date(lastSyncAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="mt-4 grid gap-5 border-t border-slate-800/80 pt-4 md:grid-cols-12 md:items-center">
          <div className="md:col-span-5">
            <div className="flex items-baseline gap-3">
              <span className="font-display text-4xl font-extrabold tracking-tight text-white transition-all sm:text-5xl">
                {scoreboard.totalRuns}/{scoreboard.wickets}
              </span>
              <span className="text-lg font-semibold text-lime-400">
                ({scoreboard.overs} ov)
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-300">
              <span>
                CRR: <strong className="text-white">{scoreboard.currentRunRate.toFixed(2)}</strong>
              </span>
              {scoreboard.target !== null && (
                <span>
                  Target: <strong className="text-lime-400">{scoreboard.target}</strong> (Need{' '}
                  {Math.max(0, scoreboard.target - scoreboard.totalRuns)})
                </span>
              )}
              <span>
                Partnership:{' '}
                <strong className="text-white">
                  {scoreboard.partnership.runs} ({scoreboard.partnership.balls})
                </strong>
              </span>
            </div>
          </div>

          {/* Batters & Bowler */}
          <div className="grid gap-3 sm:grid-cols-2 md:col-span-7">
            <div className="rounded-xl border border-slate-800 bg-[#070B14] p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Batters
              </div>
              <div className="mt-2 space-y-1.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-lime-300">
                    <User className="h-3.5 w-3.5" />
                    {scoreboard.striker}*
                  </span>
                  <span className="font-mono text-xs text-white">
                    {strikerStats ? `${strikerStats.runs} (${strikerStats.balls})` : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span className="pl-5">{scoreboard.nonStriker}</span>
                  <span className="font-mono text-xs">
                    {nonStrikerStats ? `${nonStrikerStats.runs} (${nonStrikerStats.balls})` : '—'}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#070B14] p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Current Bowler
              </div>
              <div className="mt-2 flex items-center justify-between text-sm">
                <span className="font-semibold text-white">{scoreboard.currentBowler}</span>
                <span className="font-mono text-xs text-emerald-400">
                  {bowlerStats
                    ? `${bowlerStats.wickets}/${bowlerStats.runsConceded} (${Math.floor(bowlerStats.legalBalls / 6)}.${bowlerStats.legalBalls % 6})`
                    : '—'}
                </span>
              </div>
              <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto">
                <span className="text-[10px] text-slate-500">This over:</span>
                {currentOverBalls.length === 0 ? (
                  <span className="text-[10px] text-slate-500">New over</span>
                ) : (
                  currentOverBalls.map((b) => {
                    const badge = ballBadge(b);
                    return (
                      <span
                        key={b.seq}
                        className={`inline-flex h-6 min-w-[24px] items-center justify-center rounded-md px-1.5 text-[11px] font-bold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Latest Ball Spotlight */}
      {latestBall && (
        <section className="rounded-2xl border border-lime-400/25 bg-gradient-to-r from-[#0E1525] to-[#131D33] p-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-lg font-extrabold ${
                ballBadge(latestBall).cls
              }`}
            >
              {ballBadge(latestBall).label}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                  <Activity className="h-3.5 w-3.5 text-lime-400" />
                  <span>
                    Over {latestBall.over}.{latestBall.ballInOver} • {latestBall.bowler} to{' '}
                    {latestBall.batter}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-slate-400">seq #{latestBall.seq}</span>
              </div>
              <p className="mt-1.5 text-sm text-white">
                {latestBall.commentary ?? 'Generating AI commentary...'}
              </p>
              {latestBall.commentary && (
                <span className="mt-1.5 inline-flex items-center gap-1 rounded bg-purple-500/15 px-2 py-0.5 text-[10px] font-medium text-purple-300">
                  <Sparkles className="h-3 w-3" />
                  {latestBall.commentarySource === 'llm' ? 'Groq AI Commentary' : 'Instant Commentary'}
                </span>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Ball-by-Ball Feed */}
      <section className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-white">Ball-by-Ball Feed</h2>
          <span className="text-xs text-slate-400">{reversedBalls.length} recent deliveries</span>
        </div>

        {reversedBalls.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-400">
            Waiting for the next delivery...
          </div>
        ) : (
          <div className="mt-4 divide-y divide-slate-800/70">
            {reversedBalls.map((ball) => {
              const badge = ballBadge(ball);
              return (
                <div key={ball.seq} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="w-12 shrink-0 pt-0.5 text-xs font-mono text-slate-400">
                    {ball.over}.{ball.ballInOver}
                  </div>
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${badge.cls}`}
                  >
                    {badge.label}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
                      <span className="font-semibold text-white">
                        {ball.bowler} → {ball.batter}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">#{ball.seq}</span>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
                      {ball.commentary ?? `${ball.totalRuns} run(s) scored.`}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
