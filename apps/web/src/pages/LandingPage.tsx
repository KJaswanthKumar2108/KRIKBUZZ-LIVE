import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useMatchStore } from '../stores/matchStore';
import { useAuthStore } from '../stores/authStore';
import { wsManager } from '../services/wsManager';
import { EmptyState, Panel, SkeletonBlock, StatusPill } from '../components/ui';

interface MatchSummary {
  id: string;
  name: string;
  format: string;
  status: string;
  currentInnings: number;
  dataSource?: 'SIMULATOR' | 'REAL_PROVIDER';
  providerName?: string | null;
  providerAttribution?: string | null;
  providerAttributionUrl?: string | null;
  hasBallByBall?: boolean;
  lastSyncedAt?: string | null;
  totalRuns: number | null;
  wickets: number | null;
  overs: string;
  currentRunRate: number | null;
  target: number | null;
  isDemo: boolean;
}

export function LandingPage() {
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const matchName = useMatchStore((s) => s.matchName);
  const connectionState = useMatchStore((s) => s.connectionState);
  const user = useAuthStore((s) => s.user);

  const { data: matchesData, isLoading, isError, refetch } = useQuery({
    queryKey: ['matches-list'],
    queryFn: () => apiFetch<{ matches: MatchSummary[] }>('/api/matches'),
    staleTime: 10000,
  });

  const handleRetry = () => {
    void refetch();
    wsManager.stop();
    wsManager.start('demo');
  };

  const allMatches = matchesData?.matches ?? [];
  const liveMatches = allMatches.filter((m) => m.status === 'live');
  const upcomingMatches = allMatches.filter((m) => m.status === 'upcoming');
  const completedMatches = allMatches.filter((m) => m.status === 'completed');
  const attributedProviders = Array.from(
    new Map(
      allMatches
        .filter((m) => m.dataSource === 'REAL_PROVIDER' && m.providerAttribution && m.providerAttributionUrl)
        .map((m) => [m.providerAttribution!, m.providerAttributionUrl!])
    ).entries()
  );

  return (
    <div className="space-y-8 py-2">
      {/* Hero + Live Match Focal Card */}
      <section className="grid gap-6 lg:grid-cols-12 lg:items-center">
        <div className="space-y-4 lg:col-span-6">
          <StatusPill tone="green">
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            Boundary Green • Live Cricket Match Centre
          </StatusPill>

          <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink-primary sm:text-4xl lg:text-[42px] lg:leading-[1.12]">
            Every Ball. Every Fan.{' '}
            <span className="text-green">Every Insight.</span>
          </h1>

          <p className="max-w-xl text-sm leading-relaxed text-ink-secondary sm:text-base">
            Follow ball-by-ball cricket with sequence-guaranteed WebSocket replay, transactional
            over predictions, moderated fan chat, and grounded match intelligence.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to="/match/demo"
              className="inline-flex items-center gap-2 rounded-xl bg-green px-5 py-2.5 text-sm font-bold text-green-fg transition hover:opacity-90"
            >
              <Activity className="h-4 w-4" aria-hidden="true" />
              <span>Open Live Match Centre</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            {!user && (
              <>
                <Link
                  to="/signup"
                  className="inline-flex items-center gap-2 rounded-xl border border-edge bg-card px-4 py-2.5 text-sm font-semibold text-ink-primary shadow-card transition hover:bg-pitch"
                >
                  Create Fan Account
                </Link>
                <Link
                  to="/login"
                  className="px-2.5 py-2 text-sm font-semibold text-ink-secondary transition hover:text-ink-primary"
                >
                  Sign In
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Live Match Scoreboard Preview */}
        <div className="lg:col-span-6">
          <Panel className="overflow-hidden border-t-2 border-t-green">
            <div className="flex items-center justify-between border-b border-edge bg-pitch px-5 py-3">
              <div className="flex items-center gap-2">
                <StatusPill tone="green">DEMO T20</StatusPill>
                <span className="text-xs font-medium text-ink-secondary">ID: demo</span>
              </div>
              <span className="text-xs font-semibold text-ink-secondary">
                {connectionState === 'LIVE' ? 'Live Feed Active' : connectionState}
              </span>
            </div>

            <div className="p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-md border border-edge bg-pitch px-2 py-0.5 font-display text-xs font-bold text-ink-primary">
                    MUM
                  </span>
                  <span className="text-xs font-semibold text-ink-secondary">vs</span>
                  <span className="rounded-md border border-edge bg-pitch px-2 py-0.5 font-display text-xs font-bold text-ink-primary">
                    BLR
                  </span>
                </div>
                <span className="text-xs text-ink-secondary">
                  {scoreboard ? `Innings ${scoreboard.innings}` : 'T20 Fixture'}
                </span>
              </div>

              <h2 className="mt-2 font-display text-base font-bold text-ink-primary sm:text-lg">
                {matchName}
              </h2>

              {scoreboard ? (
                <div className="mt-4 space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-4 border-t border-edge pt-4">
                    <div>
                      <div className="font-display text-4xl font-extrabold tracking-tight text-ink-primary tabular-nums sm:text-5xl">
                        <span>{scoreboard.totalRuns}</span>
                        <span className="text-ink-secondary">/</span>
                        <span className={scoreboard.wickets > 0 ? 'text-red' : 'text-ink-primary'}>
                          {scoreboard.wickets}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs font-medium text-ink-secondary tabular-nums">
                        <span>
                          Overs <strong className="text-ink-primary">{scoreboard.overs}</strong>
                        </span>
                        <span>•</span>
                        <span>
                          CRR <strong className="text-teal">{scoreboard.currentRunRate.toFixed(2)}</strong>
                        </span>
                        {scoreboard.target !== null && (
                          <>
                            <span>•</span>
                            <span>
                              Target <strong className="text-amber">{scoreboard.target}</strong>
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <Link
                      to="/match/demo"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-edge bg-pitch px-3.5 py-2 text-xs font-bold text-ink-primary transition hover:bg-selected"
                    >
                      <span>Full Scorecard</span>
                      <ArrowRight className="h-3.5 w-3.5 text-green" aria-hidden="true" />
                    </Link>
                  </div>

                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-edge bg-pitch p-3 text-xs">
                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-wider text-ink-secondary">
                        On Strike
                      </div>
                      <div className="mt-0.5 font-semibold text-ink-primary">
                        {scoreboard.striker}*
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-wider text-ink-secondary">
                        Bowling
                      </div>
                      <div className="mt-0.5 font-semibold text-teal">
                        {scoreboard.currentBowler}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-4 rounded-xl border border-edge bg-pitch p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-ink-primary">
                        {connectionState === 'OFFLINE'
                          ? 'You are currently offline'
                          : 'Awaiting live match stream'}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                        {connectionState === 'OFFLINE'
                          ? 'Connect to the network to receive live deliveries from the API.'
                          : 'Connecting to the Krikbuzz Live API and WebSocket server.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleRetry}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-edge bg-card px-3 py-1.5 text-xs font-semibold text-ink-primary transition hover:bg-selected"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-green" aria-hidden="true" />
                      Retry
                    </button>
                  </div>
                </div>
              )}
            </div>
          </Panel>
        </div>
      </section>

      {/* Match Directory (Live / Completed from API) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-ink-primary">Match Centre Directory</h2>
          <Link to="/analytics" className="text-xs font-semibold text-green hover:underline">
            View Match Analytics →
          </Link>
        </div>

        {isLoading ? (
          <SkeletonBlock className="h-24" />
        ) : isError ? (
          <Panel className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="text-xs text-red font-medium">
              Unable to reach match directory API. Check backend connectivity or view offline cached
              scorecard in Match Centre.
            </div>
            <button
              type="button"
              onClick={handleRetry}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-pitch px-3 py-1.5 text-xs font-semibold text-ink-primary hover:bg-selected"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </Panel>
        ) : liveMatches.length === 0 && upcomingMatches.length === 0 && completedMatches.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-5 w-5" />}
            title="No matches available"
            description="No active or completed fixtures returned by the API."
          />
        ) : (
          <div className="space-y-3">
            <div className="grid gap-4 sm:grid-cols-2">
              {[...liveMatches, ...upcomingMatches, ...completedMatches].map((m) => (
                <Link key={m.id} to={`/match/${m.id}`} className="group block">
                  <Panel className="p-4 transition group-hover:border-green/50">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusPill tone={m.status === 'live' ? 'green' : m.status === 'upcoming' ? 'amber' : 'neutral'}>
                          {m.status === 'live' ? 'LIVE' : m.status === 'upcoming' ? 'UPCOMING' : 'COMPLETED'} • {m.format}
                        </StatusPill>
                        <StatusPill tone={m.dataSource === 'REAL_PROVIDER' ? 'teal' : 'neutral'}>
                          {m.dataSource === 'REAL_PROVIDER' ? 'REAL MATCH' : 'SIMULATOR DEMO'}
                        </StatusPill>
                      </div>
                      <span className="text-xs text-ink-secondary tabular-nums">
                        Innings {m.currentInnings}
                      </span>
                    </div>
                    <div className="mt-2.5 font-display text-base font-bold text-ink-primary group-hover:text-green">
                      {m.name}
                    </div>
                    <div className="mt-2 flex items-center justify-between text-sm tabular-nums">
                      <span className="font-display font-extrabold text-ink-primary">
                        {m.totalRuns ?? 0}/{m.wickets ?? 0}{' '}
                        <span className="text-xs font-medium text-ink-secondary">({m.overs} ov)</span>
                      </span>
                      <span className="text-xs font-semibold text-teal">
                        {m.dataSource === 'REAL_PROVIDER' && !m.hasBallByBall
                          ? 'Score snapshots'
                          : `CRR ${(m.currentRunRate ?? 0).toFixed(2)}`}
                      </span>
                    </div>
                    {m.dataSource === 'REAL_PROVIDER' && m.lastSyncedAt && (
                      <div className="mt-2 text-[11px] text-ink-secondary">
                        Updated {new Date(m.lastSyncedAt).toLocaleTimeString()}
                      </div>
                    )}
                  </Panel>
                </Link>
              ))}
            </div>
            {attributedProviders.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 text-xs text-ink-secondary">
                {attributedProviders.map(([label, href]) => (
                  <a
                    key={label}
                    href={href}
                    target="_blank"
                    rel="nofollow noreferrer"
                    className="font-medium text-teal underline hover:opacity-80"
                  >
                    {label}
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Core Feature Navigation */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link to="/predictions" className="group block">
          <Panel className="h-full p-4 transition group-hover:border-green/40">
            <Target className="h-5 w-5 text-green" aria-hidden="true" />
            <h3 className="mt-2.5 font-display text-sm font-bold text-ink-primary">
              Over Predictions
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              Predict runs per over (0–5, 6–10, 11+) with transactional over-start locks.
            </p>
          </Panel>
        </Link>

        <Link to="/ask" className="group block">
          <Panel className="h-full p-4 transition group-hover:border-teal/40">
            <Sparkles className="h-5 w-5 text-teal" aria-hidden="true" />
            <h3 className="mt-2.5 font-display text-sm font-bold text-ink-primary">
              Ask the Match
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              Grounded AI answers backed strictly by verified PostgreSQL delivery facts.
            </p>
          </Panel>
        </Link>

        <Link to="/analytics" className="group block">
          <Panel className="h-full p-4 transition group-hover:border-teal/40">
            <BarChart3 className="h-5 w-5 text-teal" aria-hidden="true" />
            <h3 className="mt-2.5 font-display text-sm font-bold text-ink-primary">
              Scorecards & Pulse
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              Full batting, bowling, over progression charts, and innings summaries.
            </p>
          </Panel>
        </Link>

        <Link to="/match/demo" className="group block">
          <Panel className="h-full p-4 transition group-hover:border-green/40">
            <ShieldCheck className="h-5 w-5 text-amber" aria-hidden="true" />
            <h3 className="mt-2.5 font-display text-sm font-bold text-ink-primary">
              Gap-Free Replay
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              Sequence-ordered WebSocket delivery with IndexedDB offline scorecard.
            </p>
          </Panel>
        </Link>
      </section>
    </div>
  );
}
