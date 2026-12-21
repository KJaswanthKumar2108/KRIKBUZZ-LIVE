import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  LogIn,
  LogOut,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
} from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { wsManager } from '../services/wsManager';
import { ConnectionBadge, OfflineBanner } from './ConnectionBadge';

const NAV_ITEMS = [
  { to: '/match/demo', label: 'Match Centre', shortLabel: 'Live', icon: Activity },
  { to: '/predictions', label: 'Predictions', shortLabel: 'Predict', icon: Target },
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
    <div className="floodlit-backdrop flex min-h-screen flex-col bg-stadium text-ink-primary pb-16 md:pb-0">
      <header className="sticky top-0 z-40 border-b border-edge bg-stadium/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-6">
            <Link
              to="/"
              className="flex items-center gap-2.5 font-display text-base font-extrabold tracking-tight text-ink-primary sm:text-lg"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-edge bg-pavilion">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" stroke="#C7F36B" strokeWidth="2.2" />
                  <path d="M8 7C10.5 10 10.5 14 8 17" stroke="#43D6B5" strokeWidth="1.8" strokeLinecap="round" />
                  <path d="M16 7C13.5 10 13.5 14 16 17" stroke="#43D6B5" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </span>
              <span className="tracking-wide">
                KRIKBUZZ <span className="text-boundary">LIVE</span>
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-pitch text-boundary'
                          : 'text-ink-secondary hover:bg-pavilion hover:text-ink-primary'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon className="h-4 w-4" aria-hidden="true" />
                        <span>{item.label}</span>
                        {isActive && (
                          <span className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-boundary" />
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
                    `relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-pitch text-teal'
                        : 'text-ink-secondary hover:bg-pavilion hover:text-ink-primary'
                    }`
                  }
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Ops</span>
                </NavLink>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <ConnectionBadge />
            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden text-xs font-medium text-ink-secondary sm:inline">
                  {user.name}
                  {user.role === 'admin' && (
                    <span className="ml-1.5 rounded border border-teal/35 bg-teal/12 px-1.5 py-0.5 text-[10px] font-bold text-teal">
                      ADMIN
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={logout}
                  title="Sign out"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-pavilion px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-forest hover:bg-forest hover:text-ink-primary"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              </div>
            ) : (
              location.pathname !== '/login' && (
                <Link
                  to="/login"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-boundary px-3.5 py-1.5 text-xs font-bold text-ink-onLime transition hover:brightness-105"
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
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-edge bg-stadium/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-6">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `relative flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-semibold transition-colors ${
                    isActive ? 'text-boundary' : 'text-ink-secondary hover:text-ink-primary'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute top-0 left-3 right-3 h-0.5 rounded-full bg-boundary" />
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
