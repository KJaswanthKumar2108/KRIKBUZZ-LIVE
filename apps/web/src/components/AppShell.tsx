import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  Zap,
  LogOut,
  LogIn,
} from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { wsManager } from '../services/wsManager';
import { ConnectionBadge, OfflineBanner } from './ConnectionBadge';

const NAV_ITEMS = [
  { to: '/match/demo', label: 'Live', icon: Activity },
  { to: '/predictions', label: 'Predict', icon: Target },
  { to: '/leaderboard', label: 'Ranks', icon: Trophy },
  { to: '/chat', label: 'Chat', icon: MessageSquare },
  { to: '/ask', label: 'Ask AI', icon: Sparkles },
  { to: '/analytics', label: 'Stats', icon: BarChart3 },
];

export function AppShell() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const location = useLocation();

  useEffect(() => {
    wsManager.start('demo');
    return () => {
      wsManager.stop();
    };
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-[#070B14] text-slate-100 pb-16 md:pb-0">
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#070B14]/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
          <div className="flex items-center gap-6">
            <Link to="/" className="flex items-center gap-2 font-display text-lg font-extrabold tracking-tight">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-lime-400 text-slate-950">
                <Zap className="h-4 w-4 fill-current" />
              </span>
              <span>
                KRIKBUZZ <span className="text-lime-400">LIVE</span>
              </span>
            </Link>

            <nav className="hidden items-center gap-1 md:flex">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-lime-400/15 text-lime-300'
                          : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </NavLink>
                );
              })}
              {user?.role === 'admin' && (
                <NavLink
                  to="/diagnostics"
                  className={({ isActive }) =>
                    `flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-purple-500/15 text-purple-300'
                        : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                    }`
                  }
                >
                  <ShieldCheck className="h-4 w-4" />
                  Admin
                </NavLink>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <ConnectionBadge />
            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden text-xs font-medium text-slate-300 sm:inline">
                  {user.name}
                  {user.role === 'admin' && (
                    <span className="ml-1 rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] text-purple-300">
                      ADMIN
                    </span>
                  )}
                </span>
                <button
                  onClick={logout}
                  title="Sign out"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              </div>
            ) : (
              location.pathname !== '/login' && (
                <Link
                  to="/login"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-lime-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-lime-300"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Sign In
                </Link>
              )
            )}
          </div>
        </div>
      </header>

      <OfflineBanner />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5">
        <Outlet />
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-800/90 bg-[#070B14]/95 backdrop-blur-md md:hidden">
        <div className="grid grid-cols-6">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-medium ${
                    isActive ? 'text-lime-400' : 'text-slate-400'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
