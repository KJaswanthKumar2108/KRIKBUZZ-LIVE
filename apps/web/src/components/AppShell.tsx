import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bell,
  Flame,
  LogIn,
  LogOut,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  Users,
} from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { wsManager } from '../services/wsManager';
import { ConnectionBadge, OfflineBanner } from './ConnectionBadge';
import { ThemeSwitcher } from './ThemeSwitcher';

const NAV_ITEMS = [
  { to: '/match/demo', label: 'Match Centre', shortLabel: 'Live', icon: Activity },
  { to: '/arena', label: 'Fan Arena', shortLabel: 'Arena', icon: Flame },
  { to: '/predictions', label: 'Predictions', shortLabel: 'Predict', icon: Target },
  { to: '/fantasy', label: 'XI Studio', shortLabel: 'XI', icon: Users },
  { to: '/leaderboard', label: 'Leaderboard', shortLabel: 'Ranks', icon: Trophy },
  { to: '/chat', label: 'Fan Chat', shortLabel: 'Chat', icon: MessageSquare },
  { to: '/ask', label: 'Ask Match', shortLabel: 'Ask AI', icon: Sparkles },
  { to: '/analytics', label: 'Analytics', shortLabel: 'Stats', icon: BarChart3 },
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
    <div className="flex min-h-screen flex-col bg-canvas text-ink-primary pb-16 lg:pb-0">
      {/* Subtle 2px boundary-line motif at top of viewport */}
      <div className="h-0.5 w-full bg-green" aria-hidden="true" />

      <header className="sticky top-0 z-40 border-b border-edge bg-card/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-3 xl:gap-5">
            <Link
              to="/"
              className="flex shrink-0 items-center gap-2 whitespace-nowrap font-display text-sm font-extrabold tracking-tight text-ink-primary sm:text-base"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-edge bg-pitch sm:h-8 sm:w-8">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" className="stroke-green" strokeWidth="2.2" />
                  <path
                    d="M8.5 7C10.8 10 10.8 14 8.5 17"
                    className="stroke-teal"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                  <path
                    d="M15.5 7C13.2 10 13.2 14 15.5 17"
                    className="stroke-teal"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
              <span className="tracking-tight">
                Krikbuzz <span className="text-green">Live</span>
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden items-center gap-0.5 lg:flex">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[13px] font-medium transition-colors ${
                        isActive
                          ? 'bg-selected text-green font-semibold'
                          : 'text-ink-secondary hover:bg-pitch hover:text-ink-primary'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon className="h-4 w-4" aria-hidden="true" />
                        <span>{item.label}</span>
                        {isActive && (
                          <span className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-green" />
                        )}
                      </>
                    )}
                  </NavLink>
                );
              })}
              {user?.role === 'admin' && (
                <NavLink
                  to="/diagnostics"
                  className={({ isActive }) =>
                    `relative flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-selected text-teal font-semibold'
                        : 'text-ink-secondary hover:bg-pitch hover:text-ink-primary'
                    }`
                  }
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Ops</span>
                </NavLink>
              )}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <ConnectionBadge />
            <Link
              to="/alerts"
              title="Smart Match Alerts"
              aria-label="Smart Match Alerts"
              className={`inline-flex shrink-0 items-center justify-center rounded-lg border p-1.5 transition ${
                location.pathname === '/alerts'
                  ? 'border-green/40 bg-selected text-green'
                  : 'border-edge bg-pitch text-ink-secondary hover:text-ink-primary'
              }`}
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <ThemeSwitcher />
            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden text-xs font-medium text-ink-secondary xl:inline">
                  {user.name}
                  {user.role === 'admin' && (
                    <span className="ml-1.5 rounded border border-teal/30 bg-teal/10 px-1.5 py-0.5 text-[10px] font-bold text-teal">
                      ADMIN
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={logout}
                  title="Sign out"
                  aria-label="Sign out"
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-edge bg-card px-2.5 py-1.5 text-xs font-semibold text-ink-secondary transition hover:bg-pitch hover:text-ink-primary"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              </div>
            ) : (
              location.pathname !== '/login' && (
                <Link
                  to="/login"
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-green px-2.5 py-1.5 text-xs font-bold text-green-fg transition hover:opacity-90 sm:px-3"
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign In</span>
                </Link>
              )
            )}
          </div>
        </div>
      </header>

      <OfflineBanner />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Outlet />
      </main>

      {/* Mobile & Tablet Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-edge bg-card/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-8">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `relative flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-semibold transition-colors ${
                    isActive ? 'text-green' : 'text-ink-secondary hover:text-ink-primary'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute top-0 left-3 right-3 h-0.5 rounded-full bg-green" />
                    )}
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    <span>{item.shortLabel}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
