import { create } from 'zustand';

export type ThemePreference = 'daylight' | 'floodlight' | 'system';
export type ResolvedTheme = 'daylight' | 'floodlight';

const STORAGE_KEY = 'krikbuzz_theme_v1';

function getSystemIsDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readStoredPreference(): ThemePreference {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'daylight' || val === 'floodlight' || val === 'system') {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'system';
}

function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'daylight') return 'daylight';
  if (preference === 'floodlight') return 'floodlight';
  return getSystemIsDark() ? 'floodlight' : 'daylight';
}

function applyThemeToDom(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isDark = resolved === 'floodlight';
  root.classList.toggle('dark', isDark);
  root.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', isDark ? '#0C1511' : '#F5F7F2');
  }
}

interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (pref: ThemePreference) => void;
  syncFromSystem: () => void;
}

const initialPref = readStoredPreference();
const initialResolved = resolveTheme(initialPref);
applyThemeToDom(initialResolved);

export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: initialPref,
  resolved: initialResolved,
  setPreference: (preference) => {
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // ignore
    }
    const resolved = resolveTheme(preference);
    applyThemeToDom(resolved);
    set({ preference, resolved });
  },
  syncFromSystem: () => {
    const { preference } = get();
    if (preference !== 'system') return;
    const resolved = resolveTheme('system');
    applyThemeToDom(resolved);
    set({ resolved });
  },
}));

if (typeof window !== 'undefined' && window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', () => {
    useThemeStore.getState().syncFromSystem();
  });
}
