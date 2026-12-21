import { useMemo } from 'react';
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
import { Panel, SkeletonBlock, StatusPill } from '../components/ui';

interface AnalyticsMatchResponse {
  engineState: {
    currentInnings: 1 | 2;
    innings1: {
      battingTeam: string;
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

  const { overData, progressionData } = useMemo(() => {
    if (!data) return { overData: [], progressionData: [] };
    const inningsBalls = data.recentBalls.filter(
      (b) => b.innings === data.engineState.currentInnings
    );
    const overMap = new Map<number, { over: string; runs: number; wickets: number }>();
    for (const b of inningsBalls) {
      const key = b.overNumber;
      const prev = overMap.get(key) ?? { over: `Ov ${key + 1}`, runs: 0, wickets: 0 };
      prev.runs += b.totalRuns;
      if (b.isWicket) prev.wickets += 1;
      overMap.set(key, prev);
    }
    const overs = Array.from(overMap.values());
    let cumulative = 0;
    const prog = overs.map((o) => {
      cumulative += o.runs;
      return { over: o.over, totalRuns: cumulative };
    });
    return { overData: overs, progressionData: prog };
  }, [data]);

  if (isLoading || !data) {
    return (
      <div className="space-y-5">
        <SkeletonBlock className="h-44" />
        <SkeletonBlock className="h-64" />
      </div>
    );
  }

  const activeInnings =
    data.engineState.currentInnings === 2 && data.engineState.innings2
      ? data.engineState.innings2
      : data.engineState.innings1;

  const batters = Object.values(activeInnings.batters).filter((b) => b.balls > 0 || !b.isOut);
  const bowlers = Object.values(activeInnings.bowlers);

  return (
    <div className="space-y-6">
      <Panel className="p-5">
        <div className="flex items-center gap-2.5 text-teal">
          <Activity className="h-5 w-5" aria-hidden="true" />
          <h1 className="font-display text-xl font-bold text-ink-primary">
            Scorecard & Match Analytics
          </h1>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-4 tabular-nums">
          <Panel variant="pitch" className="p-3.5">
            <div className="text-[11px] font-semibold text-ink-secondary">Recent Run Rate</div>
            <div className="mt-1 font-display text-2xl font-extrabold text-green">
              {data.matchPulse.recentRunRate.toFixed(2)}
            </div>
          </Panel>
          <Panel variant="pitch" className="p-3.5">
            <div className="text-[11px] font-semibold text-ink-secondary">Recent Boundaries</div>
            <div className="mt-1 font-display text-2xl font-extrabold text-teal">
              {data.matchPulse.recentBoundaries}
            </div>
          </Panel>
          <Panel variant="pitch" className="p-3.5">
            <div className="text-[11px] font-semibold text-ink-secondary">Balls Remaining</div>
            <div className="mt-1 font-display text-2xl font-extrabold text-ink-primary">
              {data.matchPulse.ballsRemaining}
            </div>
          </Panel>
          <Panel variant="pitch" className="p-3.5">
            <div className="text-[11px] font-semibold text-ink-secondary">Required Run Rate</div>
            <div className="mt-1 font-display text-2xl font-extrabold text-amber">
              {data.matchPulse.requiredRunRate !== null
                ? data.matchPulse.requiredRunRate.toFixed(2)
                : '—'}
            </div>
          </Panel>
        </div>

        <div className="mt-3.5 space-y-1 text-xs text-ink-secondary">
          {data.matchPulse.observations.map((obs, i) => (
            <div key={i}>• {obs}</div>
          ))}
        </div>

        {data.matchPulse.winProbabilityEstimate && (
          <Panel variant="pitch" className="mt-4 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span className="font-semibold text-green">
                {activeInnings.battingTeam}:{' '}
                {data.matchPulse.winProbabilityEstimate.battingTeamPct}%
              </span>
              <span className="text-[11px] text-ink-secondary">
                {data.matchPulse.winProbabilityEstimate.label}
              </span>
              <span className="font-semibold text-teal">
                Bowling: {data.matchPulse.winProbabilityEstimate.bowlingTeamPct}%
              </span>
            </div>
            <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-canvas">
              <div
                className="bg-green transition-all"
                style={{ width: `${data.matchPulse.winProbabilityEstimate.battingTeamPct}%` }}
              />
            </div>
          </Panel>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel className="p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-ink-primary">
            <BarChart3 className="h-4 w-4 text-green" aria-hidden="true" />
            <span>Runs by Recent Overs</span>
          </div>
          <div className="h-56" aria-label="Bar chart of runs scored by recent overs">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={overData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                <XAxis dataKey="over" stroke="var(--chart-axis)" fontSize={11} />
                <YAxis stroke="var(--chart-axis)" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                    fontSize: 12,
                    borderRadius: '8px',
                  }}
                />
                <Bar dataKey="runs" name="Runs" fill="var(--accent-green)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel className="p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-ink-primary">
            <Activity className="h-4 w-4 text-teal" aria-hidden="true" />
            <span>Run Progression (Recent Overs)</span>
          </div>
          <div className="h-56" aria-label="Area chart of cumulative runs by over">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={progressionData}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                <XAxis dataKey="over" stroke="var(--chart-axis)" fontSize={11} />
                <YAxis stroke="var(--chart-axis)" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                    fontSize: 12,
                    borderRadius: '8px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="totalRuns"
                  name="Cumulative Runs"
                  stroke="var(--accent-teal)"
                  fill="var(--accent-teal)"
                  fillOpacity={0.14}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel className="overflow-hidden p-5">
          <h2 className="font-display text-base font-bold text-ink-primary">Batting Scorecard</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-edge text-ink-secondary">
                <tr>
                  <th className="py-2">Batter</th>
                  <th className="py-2 text-right">R</th>
                  <th className="py-2 text-right">B</th>
                  <th className="py-2 text-right">4s</th>
                  <th className="py-2 text-right">6s</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {batters.map((b) => (
                  <tr key={b.name}>
                    <td className="py-2 font-semibold text-ink-primary">
                      {b.name} {!b.isOut && <span className="text-green">*</span>}
                    </td>
                    <td className="py-2 text-right font-bold text-ink-primary">{b.runs}</td>
                    <td className="py-2 text-right text-ink-secondary">{b.balls}</td>
                    <td className="py-2 text-right font-semibold text-teal">{b.fours}</td>
                    <td className="py-2 text-right font-semibold text-green">{b.sixes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="overflow-hidden p-5">
          <h2 className="font-display text-base font-bold text-ink-primary">Bowling Figures</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-edge text-ink-secondary">
                <tr>
                  <th className="py-2">Bowler</th>
                  <th className="py-2 text-right">O</th>
                  <th className="py-2 text-right">R</th>
                  <th className="py-2 text-right">W</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {bowlers.map((b) => (
                  <tr key={b.name}>
                    <td className="py-2 font-semibold text-ink-primary">{b.name}</td>
                    <td className="py-2 text-right text-ink-secondary">
                      {Math.floor(b.legalBalls / 6)}.{b.legalBalls % 6}
                    </td>
                    <td className="py-2 text-right text-ink-secondary">{b.runsConceded}</td>
                    <td className="py-2 text-right font-bold text-red">{b.wickets}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      {data.inningsSummaries.length > 0 && (
        <Panel className="border-t-2 border-t-teal p-5">
          <div className="flex items-center gap-2 text-teal">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-ink-primary">
              AI Innings Summaries
            </h2>
          </div>
          <div className="mt-3 space-y-3">
            {data.inningsSummaries.map((s) => (
              <Panel key={s.innings} variant="pitch" className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-green tabular-nums">
                    Innings {s.innings}: {s.battingTeam} ({s.totalRuns}/{s.wickets} in {s.overs} ov)
                  </span>
                  <StatusPill tone="teal">{s.source}</StatusPill>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-primary">{s.summaryText}</p>
              </Panel>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
