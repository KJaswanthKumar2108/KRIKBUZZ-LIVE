import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, BarChart3, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface AnalyticsMatchResponse {
  engineState: {
    currentInnings: 1 | 2;
    innings1: {
      battingTeam: string;
      batters: Record<string, { name: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean }>;
      bowlers: Record<string, { name: string; legalBalls: number; runsConceded: number; wickets: number }>;
    };
    innings2: {
      battingTeam: string;
      batters: Record<string, { name: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean }>;
      bowlers: Record<string, { name: string; legalBalls: number; runsConceded: number; wickets: number }>;
    } | null;
  };
  recentBalls: Array<{
    seq: number;
    innings: number;
    overNumber: number;
    totalRuns: number;
    isWicket: boolean;
  }>;
  inningsSummaries: Array<{
    innings: number;
    battingTeam: string;
    totalRuns: number;
    wickets: number;
    overs: string;
    summaryText: string;
    highlights: string[];
    source: string;
  }>;
  matchPulse: {
    recentRuns: number;
    recentWickets: number;
    recentBoundaries: number;
    recentRunRate: number;
    currentRunRate: number;
    requiredRunRate: number | null;
    ballsRemaining: number;
    observations: string[];
    winProbabilityEstimate: {
      battingTeamPct: number;
      bowlingTeamPct: number;
      label: string;
    } | null;
  };
}

export function AnalyticsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['match-analytics', 'demo'],
    queryFn: () => apiFetch<AnalyticsMatchResponse>('/api/matches/demo'),
    refetchInterval: 5000,
  });

  if (isLoading || !data) {
    return <div className="h-64 animate-pulse rounded-2xl border border-slate-800 bg-[#0E1525]" />;
  }

  const activeInnings =
    data.engineState.currentInnings === 2 && data.engineState.innings2
      ? data.engineState.innings2
      : data.engineState.innings1;

  const inningsBalls = data.recentBalls.filter((b) => b.innings === data.engineState.currentInnings);

  const overMap = new Map<number, { over: string; runs: number; wickets: number }>();
  for (const b of inningsBalls) {
    const key = b.overNumber;
    const prev = overMap.get(key) ?? { over: `Ov ${key + 1}`, runs: 0, wickets: 0 };
    prev.runs += b.totalRuns;
    if (b.isWicket) prev.wickets += 1;
    overMap.set(key, prev);
  }
  const overData = Array.from(overMap.values());

  let cumulative = 0;
  const progressionData = overData.map((o) => {
    cumulative += o.runs;
    return { over: o.over, totalRuns: cumulative };
  });

  const batters = Object.values(activeInnings.batters).filter((b) => b.balls > 0 || !b.isOut);
  const bowlers = Object.values(activeInnings.bowlers);

  return (
    <div className="space-y-6">
      {/* Match Pulse */}
      <section className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5">
        <div className="flex items-center gap-2 text-lime-400">
          <Activity className="h-5 w-5" />
          <h1 className="font-display text-xl font-bold text-white">Match Analytics & Pulse</h1>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-[#070B14] p-3">
            <div className="text-[11px] text-slate-400">Recent Run Rate</div>
            <div className="mt-1 font-display text-xl font-bold text-lime-400">
              {data.matchPulse.recentRunRate.toFixed(2)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#070B14] p-3">
            <div className="text-[11px] text-slate-400">Recent Boundaries</div>
            <div className="mt-1 font-display text-xl font-bold text-emerald-400">
              {data.matchPulse.recentBoundaries}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#070B14] p-3">
            <div className="text-[11px] text-slate-400">Balls Remaining</div>
            <div className="mt-1 font-display text-xl font-bold text-white">
              {data.matchPulse.ballsRemaining}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#070B14] p-3">
            <div className="text-[11px] text-slate-400">Required Run Rate</div>
            <div className="mt-1 font-display text-xl font-bold text-amber-300">
              {data.matchPulse.requiredRunRate !== null
                ? data.matchPulse.requiredRunRate.toFixed(2)
                : '—'}
            </div>
          </div>
        </div>

        <div className="mt-3 space-y-1 text-xs text-slate-300">
          {data.matchPulse.observations.map((obs, i) => (
            <div key={i}>• {obs}</div>
          ))}
        </div>

        {data.matchPulse.winProbabilityEstimate && (
          <div className="mt-4 rounded-xl border border-slate-800 bg-[#070B14] p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-white">
                {activeInnings.battingTeam}: {data.matchPulse.winProbabilityEstimate.battingTeamPct}%
              </span>
              <span className="text-[10px] text-slate-400">
                {data.matchPulse.winProbabilityEstimate.label}
              </span>
              <span className="font-semibold text-slate-300">
                Bowling: {data.matchPulse.winProbabilityEstimate.bowlingTeamPct}%
              </span>
            </div>
            <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className="bg-lime-400 transition-all"
                style={{ width: `${data.matchPulse.winProbabilityEstimate.battingTeamPct}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Charts */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-white">
            <BarChart3 className="h-4 w-4 text-lime-400" />
            Runs by Recent Overs
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={overData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2942" />
                <XAxis dataKey="over" stroke="#94A3B8" fontSize={11} />
                <YAxis stroke="#94A3B8" fontSize={11} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#070B14', borderColor: '#1E2942', fontSize: 12 }}
                />
                <Bar dataKey="runs" fill="#A3E635" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-white">
            <Activity className="h-4 w-4 text-emerald-400" />
            Run Progression (Recent Overs)
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={progressionData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2942" />
                <XAxis dataKey="over" stroke="#94A3B8" fontSize={11} />
                <YAxis stroke="#94A3B8" fontSize={11} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#070B14', borderColor: '#1E2942', fontSize: 12 }}
                />
                <Area
                  type="monotone"
                  dataKey="totalRuns"
                  stroke="#10B981"
                  fill="#10B981"
                  fillOpacity={0.2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Batting & Bowling Scorecards */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5">
          <h2 className="font-display text-base font-bold text-white">Batting Scorecard</h2>
          <table className="mt-3 w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2">Batter</th>
                <th className="py-2 text-right">R</th>
                <th className="py-2 text-right">B</th>
                <th className="py-2 text-right">4s</th>
                <th className="py-2 text-right">6s</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {batters.map((b) => (
                <tr key={b.name}>
                  <td className="py-2 font-medium text-white">
                    {b.name} {!b.isOut && <span className="text-lime-400">*</span>}
                  </td>
                  <td className="py-2 text-right font-bold text-white">{b.runs}</td>
                  <td className="py-2 text-right text-slate-300">{b.balls}</td>
                  <td className="py-2 text-right text-slate-300">{b.fours}</td>
                  <td className="py-2 text-right text-slate-300">{b.sixes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5">
          <h2 className="font-display text-base font-bold text-white">Bowling Figures</h2>
          <table className="mt-3 w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2">Bowler</th>
                <th className="py-2 text-right">O</th>
                <th className="py-2 text-right">R</th>
                <th className="py-2 text-right">W</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {bowlers.map((b) => (
                <tr key={b.name}>
                  <td className="py-2 font-medium text-white">{b.name}</td>
                  <td className="py-2 text-right text-slate-300">
                    {Math.floor(b.legalBalls / 6)}.{b.legalBalls % 6}
                  </td>
                  <td className="py-2 text-right text-slate-300">{b.runsConceded}</td>
                  <td className="py-2 text-right font-bold text-emerald-400">{b.wickets}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      {/* AI Innings Summaries */}
      {data.inningsSummaries.length > 0 && (
        <section className="rounded-2xl border border-purple-500/25 bg-[#0E1525] p-5">
          <div className="flex items-center gap-2 text-purple-400">
            <Sparkles className="h-5 w-5" />
            <h2 className="font-display text-base font-bold text-white">AI Innings Summaries</h2>
          </div>
          <div className="mt-3 space-y-4">
            {data.inningsSummaries.map((s) => (
              <div key={s.innings} className="rounded-xl border border-slate-800 bg-[#070B14] p-4">
                <div className="text-xs font-bold text-lime-400">
                  Innings {s.innings}: {s.battingTeam} ({s.totalRuns}/{s.wickets} in {s.overs} ov)
                </div>
                <p className="mt-1.5 text-sm text-slate-200">{s.summaryText}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
