// theme.ts — OS-inherited light/dark theme controller (feature 019a).
//
// Default follows the OS (`prefers-color-scheme`); an explicit user choice is
// persisted and wins over the OS. The choice is applied by stamping
// `data-theme="light|dark"` on <html> (CSS in styles.css keys off it); when no
// explicit choice exists we leave the attribute unset so the media query drives it.
export type ThemeChoice = 'light' | 'dark' | 'system';

const KEY = 'landfall.theme';

export function getStoredChoice(): ThemeChoice {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

/** The theme actually in effect right now (resolves 'system' against the OS). */
export function effectiveTheme(): 'light' | 'dark' {
  const choice = getStoredChoice();
  if (choice !== 'system') return choice;
  // Render-safe without a window (server render, the Edge panel's specs):
  // "system" resolves to light until a real `matchMedia` says otherwise.
  const prefersDark =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  return prefersDark ? 'dark' : 'light';
}

/** Apply the current choice to <html> (unset attribute => OS media query drives it). */
export function applyTheme(): void {
  const choice = getStoredChoice();
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
}

/** Persist a choice and apply it immediately. */
export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'system') window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, choice);
  } catch {
    /* ignore storage errors */
  }
  applyTheme();
}

/** Toggle between light and dark based on what's currently in effect. */
export function toggleTheme(): 'light' | 'dark' {
  const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
  setTheme(next);
  return next;
}

/** Call once at startup: apply the stored choice and keep 'system' in sync with the OS. */
export function initTheme(): void {
  applyTheme();
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (getStoredChoice() === 'system') applyTheme();
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
  }
}
