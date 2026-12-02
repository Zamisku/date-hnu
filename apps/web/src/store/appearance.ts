import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'pm_theme_mode';

export function applyThemeToDocument(mode: ThemeMode) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.style.colorScheme = mode;
}

function readStoredTheme(): ThemeMode {
  if (typeof localStorage === 'undefined') return 'light';
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function persistTheme(mode: ThemeMode) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    /* private mode or a blocked storage partition */
  }
}

interface AppearanceState {
  themeMode: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  toggleTheme: () => void;
}

export const useAppearance = create<AppearanceState>((set, get) => ({
  themeMode: readStoredTheme(),
  setTheme: (mode) => {
    persistTheme(mode);
    applyThemeToDocument(mode);
    set({ themeMode: mode });
  },
  toggleTheme: () => {
    const next = get().themeMode === 'dark' ? 'light' : 'dark';
    get().setTheme(next);
  },
}));
