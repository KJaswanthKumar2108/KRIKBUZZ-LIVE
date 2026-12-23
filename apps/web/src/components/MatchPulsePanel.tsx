import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Flame, Gauge, TrendingUp } from 'lucide-react';
import { useMatchStore } from '../stores/matchStore';
import { Panel, StatusPill } from './ui';

export function MatchPulsePanel() {
  const pulse = useMatchStore((s) => s.matchPulse);

  if (!pulse) {
    return null;
  }

  const { winProbability, momentum, pressure, explanation, keyMoments, timeline } = pulse;

  return (
    <Panel className="overflow-hidden border-t-2 border-t-teal">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge bg-pitch px-5 py-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-teal" aria-hidden="true" />
          <h2 className="font-display text-sm font-bold text-ink-primary sm:text-base">
            MatchPulse AI
          </h2>
          <StatusPill tone="teal">{momentum.shiftLabel}</StatusPill>
        </div>
        <span className="text-[11px] font-medium text-ink-secondary">
          {winProbability.modelLabel}
        </span>
      </div>

      <div className="grid gap-5 p-5 lg:grid-cols-12">
        {/* Left: Win Probability + Match Pressure + Explanation */}
        <div className="space-y-4 lg:col-span-6">
          {/* Win Probability Bar */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-green tabular-nums">
                {winProbability.battingTeam} {winProbability.battingTeamPct}%
              </span>
              <span className="text-[11px] font-semibold text-ink-secondary">
                {winProbability.isTied
                  ? 'Match Tied'
                  : winProbability.favouredTeam
                    ? `Favoured: ${winProbability.favouredTeam}`
                    : 'Evenly Poised'}
              </span>
              <span className="font-bold text-teal tabular-nums">
                {winProbability.bowlingTeamPct}% {winProbability.bowlingTeam}
              </span>
            </div>

            <div
              className="mt-2 flex h-3 overflow-hidden rounded-full border border-edge bg-pitch"
              role="img"
              aria-label={`Win probability: ${winProbability.battingTeam} ${winProbability.battingTeamPct}%, ${winProbability.bowlingTeam} ${winProbability.bowlingTeamPct}%`}
            >
              <div
                className="bg-green transition-all duration-300"
                style={{ width: `${winProbability.battingTeamPct}%` }}
              />
              <div
                className="bg-teal transition-all duration-300"
                style={{ width: `${winProbability.bowlingTeamPct}%` }}
              />
            </div>
          </div>

          {/* Match Pressure Metrics */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 tabular-nums">
            <Panel variant="pitch" className="p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
                CRR
              </div>
              <div className="mt-0.5 font-display text-base font-extrabold text-teal">
                {pressure.currentRunRate.toFixed(2)}
              </div>
            </Panel>
            <Panel variant="pitch" className="p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
                RRR
              </div>
              <div className="mt-0.5 font-display text-base font-extrabold text-amber">
                {pressure.requiredRunRate !== null ? pressure.requiredRunRate.toFixed(2) : '—'}
              </div>
            </Panel>
            <Panel variant="pitch" className="p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
                Wkts Left
              </div>
              <div className="mt-0.5 font-display text-base font-extrabold text-ink-primary">
                {pressure.wicketsRemaining}
              </div>
            </Panel>
            <Panel variant="pitch" className="p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
                Recent RPO
              </div>
              <div className="mt-0.5 font-display text-base font-extrabold text-green">
                {pressure.recentScoringRate.toFixed(2)}
              </div>
            </Panel>
          </div>

          {/* Grounded Explanation */}
          <Panel variant="pitch" className="flex items-start gap-2.5 p-3">
            <Gauge className="mt-0.5 h-4 w-4 shrink-0 text-teal" aria-hidden="true" />
            <div className="text-xs leading-relaxed text-ink-primary">{explanation}</div>
          </Panel>
        </div>

        {/* Right: Momentum Graph + Key Moments */}
        <div className="space-y-4 lg:col-span-6">
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-bold text-ink-primary">
                <TrendingUp className="h-3.5 w-3.5 text-teal" aria-hidden="true" />
                Rolling Match Momentum
              </span>
              <span className="text-ink-secondary tabular-nums">
                Score:{' '}
                <strong
                  className={
                    momentum.score >= 15
                      ? 'text-green'
                      : momentum.score <= -15
                        ? 'text-red'
                        : 'text-ink-primary'
                  }
                >
                  {momentum.score > 0 ? `+${momentum.score}` : momentum.score}
                </strong>
              </span>
            </div>

            <div className="h-36 w-full" aria-label="Match momentum chart">
              {timeline.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={timeline}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
                    <XAxis dataKey="overLabel" stroke="var(--chart-axis)" fontSize={10} />
                    <YAxis domain={[-100, 100]} stroke="var(--chart-axis)" fontSize={10} />
                    <ReferenceLine y={0} stroke="var(--border-subtle)" strokeWidth={1.5} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                        fontSize: 11,
                        borderRadius: '8px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="momentumScore"
                      name="Momentum"
                      stroke="var(--accent-teal)"
                      fill="var(--accent-teal)"
                      fillOpacity={0.14}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center rounded-xl border border-edge bg-pitch text-xs text-ink-secondary">
                  Awaiting deliveries for momentum timeline...
                </div>
              )}
            </div>
          </div>

          {keyMoments.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-ink-primary">
                <Flame className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                Key Momentum Moments
              </div>
              <div className="space-y-1.5">
                {keyMoments.slice(0, 3).map((m) => (
                  <div
                    key={`${m.seq}-${m.type}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-edge bg-pitch px-3 py-1.5 text-xs"
                  >
                    <span className="truncate font-medium text-ink-primary">{m.title}</span>
                    <span
                      className={`shrink-0 text-[10px] font-bold uppercase ${
                        m.impact === 'batting'
                          ? 'text-green'
                          : m.impact === 'bowling'
                            ? 'text-red'
                            : 'text-ink-secondary'
                      }`}
                    >
                      {m.over}.{m.ballInOver}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
