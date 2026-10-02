// useDemoParam — whether the demo catalog is open, kept in the address as
// `&demo=1` so the view can be linked and the browser's Back closes it.
//
// Opening PUSHES a history entry without the app's navigate event: `App.tsx`
// keys the dashboard on a URL snapshot it advances only on that event and on
// `popstate`, so a silent push opens the catalog over the page as it is,
// with no remount. Back then pops to the address the snapshot already holds,
// which also does not remount; this hook hears the `popstate` and closes.
//
// Closing by hand goes Back when this hook pushed the entry (so the history
// holds no dead "catalog open" step), and rewrites the address in place when
// the page was opened from a link that already carried `&demo=1`.
//
// The Incidents page can show two openers (the header button and the empty
// state's pointer), so the state is one small store both subscribe to.
import React from 'react';

const PARAM = 'demo';
const listeners = new Set<() => void>();
/** Used only where there is no address to keep it in (unit tests). */
let memoryOpen = false;

interface AddressWindow {
  location?: { pathname: string; search: string };
  history?: {
    state: unknown;
    pushState(state: unknown, unused: string, url: string): void;
    replaceState(state: unknown, unused: string, url: string): void;
    back(): void;
  };
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

function addressWindow(): AddressWindow | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as AddressWindow;
  return w.location && w.history && typeof w.history.pushState === 'function' ? w : null;
}

function readOpen(): boolean {
  const w = addressWindow();
  if (!w?.location) return memoryOpen;
  return new URLSearchParams(w.location.search).get(PARAM) === '1';
}

function urlWith(w: AddressWindow, open: boolean): string {
  const p = new URLSearchParams(w.location!.search);
  if (open) p.set(PARAM, '1');
  else p.delete(PARAM);
  const q = p.toString();
  return q ? `${w.location!.pathname}?${q}` : w.location!.pathname;
}

function emit(): void {
  for (const l of [...listeners]) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const w = addressWindow();
  w?.addEventListener?.('popstate', listener);
  return () => {
    listeners.delete(listener);
    w?.removeEventListener?.('popstate', listener);
  };
}

export function openDemoCatalog(): void {
  if (readOpen()) return;
  const w = addressWindow();
  if (w?.history) w.history.pushState({ practiceDemo: true }, '', urlWith(w, true));
  else memoryOpen = true;
  emit();
}

export function closeDemoCatalog(): void {
  if (!readOpen()) return;
  const w = addressWindow();
  if (!w?.history) {
    memoryOpen = false;
    emit();
    return;
  }
  const pushedHere = (w.history.state as { practiceDemo?: boolean } | null)?.practiceDemo === true;
  if (pushedHere) {
    w.history.back(); // `popstate` tells the subscribers
    return;
  }
  w.history.replaceState(w.history.state, '', urlWith(w, false));
  emit();
}

export function useDemoParam(): { open: boolean; show: () => void; hide: () => void } {
  const open = React.useSyncExternalStore(subscribe, readOpen, () => false);
  return { open, show: openDemoCatalog, hide: closeDemoCatalog };
}

/** For tests: forget the in-memory state. */
export function __resetDemoParamForTests(): void {
  memoryOpen = false;
  listeners.clear();
}
