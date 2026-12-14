import { useEffect, useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

const QUERY = '(prefers-color-scheme: dark)';
const STORAGE_KEY = 'skills-theme';

const listeners = new Set<() => void>();

function readStoredTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function writeStoredTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota / privacy mode errors; in-memory class toggle still works.
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const media = window.matchMedia(QUERY);
  media.addEventListener('change', onChange);
  return () => {
    listeners.delete(onChange);
    media.removeEventListener('change', onChange);
  };
}

function getSnapshot(): Theme {
  const stored = readStoredTheme();
  if (stored !== null) return stored;
  return window.matchMedia(QUERY).matches ? 'dark' : 'light';
}

export function setTheme(next: Theme): void {
  writeStoredTheme(next);
  document.documentElement.classList.toggle('dark', next === 'dark');
  emit();
}

/**
 * Tracks the active theme (persisted user override in localStorage, falling back to OS
 * `prefers-color-scheme`) and keeps the `dark` class on `<html>` in sync.
 */
export function useSystemTheme(): Theme {
  const theme = useSyncExternalStore(subscribe, getSnapshot, () => 'light' as const);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);
  return theme;
}

/** Returns the active theme and a toggle callback for light/dark switching. */
export function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const theme = useSystemTheme();
  return {
    theme,
    toggleTheme: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
  };
}
