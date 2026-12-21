import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
} from 'lucide-react';
import { useMatchStore } from '../stores/matchStore';
import { useAuthStore } from '../stores/authStore';
import { wsManager } from '../services/wsManager';
import { Panel, StatusPill } from '../components/ui';

export function LandingPage() {
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const matchName = useMatchStore((s) => s.matchName);
  const connectionState = useMatchStore((s) => s.connectionState);
  const user = useAuthStore((s) => s.user);

  const handleRetry = () => {
    wsManager.stop();
    wsManager.start('demo');
  };

  return (
    <div className="space-y-8 py-2">
      {/* Broadcast Hero + Live Match Focal Card */}
      <section className="grid gap-6 lg:grid-cols-12 lg:items-center">
        <div className="space-y-4 lg:col-span-6">
          <StatusPill tone="teal">
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            Floodlit Pavilion • Live Broadcast Match Centre
          </StatusPill>

          <h1 className="font-display text-4xl font-extrabold tracking-tight text-ink-primary sm:text-5xl">
            Every Ball. Every Fan.{' '}
            <span className="text-boundary">Every Insight.</span>
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-ink-secondary">
            Sequence-guaranteed ball-by-ball telemetry, transactional over predictions,
            grounded match intelligence, and moderated fan conversation in real time.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link
              to="/match/demo"
              className="inline-flex items-center gap-2 rounded-xl bg-boundary px-5 py-3 text-sm font-bold text-ink-onLime transition hover:brightness-105"
            >
              <Activity className="h-4 w-4" aria-hidden="true" />
              <span>Enter Live Match Centre</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            {!user && (
              <>
                <Link
                  to="/signup"
                  className="inline-flex items-center gap-2 rounded-xl border border-edge bg-pavilion px-4 py-3 text-sm font-semibold text-ink-primary transition hover:border-forest hover:bg-forest"
                >
                  Create Fan Account
                </Link>
                <Link
                  to="/login"
                  className="px-3 py-2 text-sm font-semibold text-ink-secondary transition hover:text-ink-primary"
                >
                  Sign In
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Live Match Scoreboard Preview (Visual Focal Point) */}
        <div className="lg:col-span-6">
          <Panel className="overflow-hidden shadow-2xl shadow-black/40">
            <div className="flex items-center justify-between border-b border-edge bg-pitch px-5 py-3">
              <div className="flex items-center gap-2">
                <StatusPill tone="lime">DEMO T20</StatusPill>
                <span className="text-xs font-medium text-ink-secondary">Match ID: demo</span>
              </div>
              <span className="text-xs font-semibold text-teal">
                {connectionState === 'LIVE' ? 'Live Feed Active' : connectionState}
              </span>
            </div>

            <div className="p-5">
              <h2 className="font-display text-lg font-bold text-ink-primary">{matchName}</h2>

              {scoreboard ? (
                <div className="mt-4 space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-4 border-t border-edge pt-4">
                    <div>
                      <div className="font-display text-5xl font-extrabold tracking-tight text-ink-primary tabular-nums">
                        <span className="text-boundary">{scoreboard.totalRuns}</span>
                        <span className="text-ink-secondary">/</span>
                        <span className={scoreboard.wickets > 0 ? 'text-coral' : 'text-ink-primary'}>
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
                      className="inline-flex items-center gap-1.5 rounded-xl border border-edge bg-pitch px-3.5 py-2 text-xs font-bold text-ink-primary transition hover:border-boundary/50 hover:bg-forest"
                    >
                      <span>Full Scorecard</span>
                      <ArrowRight className="h-3.5 w-3.5 text-boundary" aria-hidden="true" />
                    </Link>
                  </div>

                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-edge bg-pitch p-3 text-xs">
                    <div>
                      <div className="text-[11px] uppercase tracking-wider text-ink-secondary">
                        On Strike
                      </div>
                      <div className="mt-0.5 font-semibold text-ink-primary">
                        {scoreboard.striker}*
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] uppercase tracking-wider text-ink-secondary">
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
                          : 'Connecting to the Krikbuzz Live WebSocket server for authoritative scoreboard state.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleRetry}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-edge bg-forest px-3 py-1.5 text-xs font-semibold text-ink-primary transition hover:border-boundary/50"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-boundary" aria-hidden="true" />
                      Retry
                    </button>
                  </div>
                </div>
              )}
            </div>
          </Panel>
        </div>
      </section>

      {/* Core Broadcast Capabilities */}
      <section className="grid gap-4 sm:grid-cols-3">
        <Panel className="p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-edge bg-pitch text-boundary">
            <Target className="h-4 w-4" aria-hidden="true" />
          </div>
          <h3 className="mt-3 font-display text-base font-bold text-ink-primary">
            Over Predictions
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
            Lock your run bucket before the first ball of the over. Transactional over-start
            enforcement and live tournament standings.
          </p>
        </Panel>

        <Panel className="p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-edge bg-pitch text-teal">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </div>
          <h3 className="mt-3 font-display text-base font-bold text-ink-primary">
            Grounded Match AI
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
            Non-blocking ball commentary and Ask the Match backed strictly by verified
            PostgreSQL delivery records.
          </p>
        </Panel>

        <Panel className="p-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-edge bg-pitch text-amber">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </div>
          <h3 className="mt-3 font-display text-base font-bold text-ink-primary">
            Gap-Free Replay
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
            Sequence-ordered WebSocket delivery with IndexedDB offline scorecard persistence and
            automatic catch-up on reconnect.
          </p>
        </Panel>
      </section>
    </div>
  );
}
