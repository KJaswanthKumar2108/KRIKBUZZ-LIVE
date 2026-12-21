import { Monitor, Moon, Sun } from 'lucide-react';
import { useThemeStore, type ThemePreference } from '../stores/themeStore';

const OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  title: string;
  icon: typeof Sun;
}> = [
  { value: 'daylight', label: 'Daylight', title: 'Daylight (Light mode)', icon: Sun },
  { value: 'floodlight', label: 'Floodlight', title: 'Floodlight (Dark mode)', icon: Moon },
  { value: 'system', label: 'System', title: 'Follow system preference', icon: Monitor },
];

export function ThemeSwitcher() {
  const preference = useThemeStore((s) => s.preference);
  const setPreference = useThemeStore((s) => s.setPreference);

  const cycleTheme = () => {
    const order: ThemePreference[] = ['daylight', 'floodlight', 'system'];
    const next = order[(order.indexOf(preference) + 1) % order.length];
    setPreference(next);
  };

  const currentOpt = OPTIONS.find((o) => o.value === preference) ?? OPTIONS[2];
  const CurrentIcon = currentOpt.icon;

  return (
    <>
      {/* Compact single-button cycler on small mobile screens (<640px) */}
      <button
        type="button"
        onClick={cycleTheme}
        title={`Theme: ${currentOpt.label} (tap to switch)`}
        aria-label={`Theme: ${currentOpt.label}. Activate to switch theme.`}
        className="inline-flex shrink-0 items-center justify-center rounded-lg border border-edge bg-pitch p-1.5 text-ink-primary transition hover:bg-selected sm:hidden"
      >
        <CurrentIcon className="h-3.5 w-3.5 text-green" aria-hidden="true" />
      </button>

      {/* Full 3-option segmented control on sm+ */}
      <div
        role="group"
        aria-label="Theme preference"
        className="hidden shrink-0 items-center rounded-lg border border-edge bg-pitch p-0.5 sm:inline-flex"
      >
        {OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const active = preference === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              title={opt.title}
              aria-label={opt.title}
              aria-pressed={active}
              onClick={() => setPreference(opt.value)}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold transition ${
                active
                  ? 'bg-card text-green shadow-card'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">{opt.label}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
