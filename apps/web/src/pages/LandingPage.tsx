import { Link } from 'react-router-dom';
import { Activity, ArrowRight, Shield, Sparkles, Target, Zap } from 'lucide-react';
import { useMatchStore } from '../stores/matchStore';
import { useAuthStore } from '../stores/authStore';

export function LandingPage() {
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const matchName = useMatchStore((s) => s.matchName);
  const user = useAuthStore((s) => s.user);

  return (
    <div className="space-y-8 py-4">
      {/* Hero & Immediate Live Match Card */}
      <section className="grid gap-6 lg:grid-cols-12 lg:items-center">
        <div className="space-y-4 lg:col-span-7">
          <div className="inline-flex items-center gap-2 rounded-full border border-lime-400/25 bg-lime-400/10 px-3 py-1 text-xs font-semibold text-lime-300">
            <Zap className="h-3.5 w-3.5" />
            Always-Live Demo Match • Real-Time Event Replay
          </div>
          <h1 className="font-display text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
            Every Ball. Every Fan. <span className="text-lime-400">Every Insight.</span>
          </h1>
          <p className="max-w-xl text-base text-slate-300">
            Follow ball-by-ball cricket with sequence-guaranteed WebSocket delivery, grounded AI
            match intelligence, live over predictions, and moderated fan chat.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to="/match/demo"
              className="inline-flex items-center gap-2 rounded-xl bg-lime-400 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-lime-300"
            >
              <Activity className="h-4 w-4" />
              Enter Live Match Centre
              <ArrowRight className="h-4 w-4" />
            </Link>
            {!user && (
              <>
                <Link
                  to="/signup"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-semibold text-slate-100 hover:border-slate-500"
                >
                  Create Fan Account
                </Link>
                <Link
                  to="/login"
                  className="px-3 py-2 text-sm font-medium text-slate-400 hover:text-white"
                >
                  Sign In
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Live Demo Match Preview Card */}
        <div className="rounded-2xl border border-slate-800 bg-[#0E1525] p-5 shadow-xl lg:col-span-5">
          <div className="flex items-center justify-between">
            <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-400">
              Demo T20 • Always Live
            </span>
            <span className="text-xs text-slate-400">ID: demo</span>
          </div>
          <h2 className="mt-3 font-display text-lg font-bold text-white">{matchName}</h2>
          {scoreboard ? (
            <div className="mt-4 flex items-baseline justify-between border-t border-slate-800 pt-4">
              <div>
                <div className="font-display text-4xl font-extrabold text-lime-400">
                  {scoreboard.totalRuns}/{scoreboard.wickets}
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  Innings {scoreboard.innings} • Overs {scoreboard.overs} • CRR{' '}
                  {scoreboard.currentRunRate.toFixed(2)}
                </div>
              </div>
              <Link
                to="/match/demo"
                className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700"
              >
                Watch Ball-by-Ball
              </Link>
            </div>
          ) : (
            <div className="mt-4 border-t border-slate-800 pt-4 text-sm text-slate-400">
              Connecting to live match stream...
            </div>
          )}
        </div>
      </section>

      {/* Core Capabilities */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800/80 bg-[#0E1525] p-4">
          <Target className="h-5 w-5 text-lime-400" />
          <h3 className="mt-2.5 font-display text-base font-bold text-white">Over Predictions</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Predict runs per over before the first ball bowls. Transactional locking & live
            leaderboards.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/80 bg-[#0E1525] p-4">
          <Sparkles className="h-5 w-5 text-purple-400" />
          <h3 className="mt-2.5 font-display text-base font-bold text-white">Grounded Match AI</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Async ball commentary and Ask the Match powered by verified PostgreSQL match facts.
          </p>
        </div>
        <div className="rounded-xl border border-slate-800/80 bg-[#0E1525] p-4">
          <Shield className="h-5 w-5 text-emerald-400" />
          <h3 className="mt-2.5 font-display text-base font-bold text-white">Gap-Free Replay</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Sequence-ordered WebSockets with IndexedDB offline scorecard and automatic catch-up.
          </p>
        </div>
      </section>
    </div>
  );
}
