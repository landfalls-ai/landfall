// canvasView — feature 20260904-130050 (FR-009, FR-013). A viewer's OWN time
// window and live setting for one war room's canvas, kept in localStorage like
// `canvasLayout.ts`: never sent to the server, never shared — how one person
// looks at the room, not a fact about the incident. Pure functions here; the
// hook (`hooks/useCanvasView.ts`) is the only place that touches React.
import { WINDOW_PRESETS, incidentWindow, parseWindow, type ResolvedWindow, type TimeWindow, type WindowPreset } from '@landfall/widget-catalog';

export type CanvasWindowChoice = WindowPreset | { from: string; to: string };
export type LiveInterval = 5000 | 15000 | 30000 | 60000;
export const LIVE_INTERVALS: ReadonlyArray<{ ms: LiveInterval; label: string }> = [
  { ms: 5000, label: '5s' },
  { ms: 15000, label: '15s' },
  { ms: 30000, label: '30s' },
  { ms: 60000, label: '60s' },
];

export interface CanvasView {
  v: 1;
  window: CanvasWindowChoice;
  live: boolean;
  intervalMs: LiveInterval;
}

export const DEFAULT_VIEW: CanvasView = { v: 1, window: 'incident', live: true, intervalMs: 15000 };

export function viewKey(slug: string, incident: string): string {
  return `landfall.warroom.canvasView.${slug}.${incident}`;
}

export function isPreset(w: CanvasWindowChoice): w is WindowPreset {
  return typeof w === 'string';
}

/** The request window the batched data call sends for a choice. The incident
 * window sends NONE: the server computes it from the incident's own open time
 * and labels it "incident window", so the toolbar and every card agree. */
export function requestWindowFor(choice: CanvasWindowChoice, openedAt: string | undefined, now: number = Date.now()): TimeWindow | undefined {
  void openedAt;
  void now;
  if (!isPreset(choice)) return { from: choice.from, to: choice.to };
  if (choice === 'incident') return undefined;
  const preset = WINDOW_PRESETS.find((p) => p.key === choice);
  return { lookback: preset?.lookback ?? '1h' };
}

/** A stable key for the choice (query cache key) that does not change every second for sliding windows. */
export function windowKeyFor(choice: CanvasWindowChoice): string {
  return isPreset(choice) ? choice : `${choice.from}..${choice.to}`;
}

/**
 * Would "widen to the incident window" actually widen?
 *
 * The empty-state offer used to be gated on `choice === 'incident'` — preset identity,
 * not coverage — and the two are not the same thing. The incident window runs from 30
 * minutes before the incident opened until now, so an incident opened ten minutes ago
 * has a window about forty minutes long. A viewer who picked "Last 24 hours" is NOT on
 * the incident window, so the old check offered them a widen, and taking it would have
 * cut their view from twenty-four hours down to forty minutes: the exact opposite of
 * what the button says.
 *
 * So the question is about the ranges, not the labels: the incident window must cover
 * everything the current choice covers, and reach further in at least one direction.
 * An unresolvable choice earns no offer, because nothing can be claimed about it.
 */
export function widensToIncident(choice: CanvasWindowChoice, openedAt: string | undefined, now: number = Date.now()): boolean {
  if (isPreset(choice) && choice === 'incident') return false;
  const inc = incidentWindow(openedAt, now);
  const cur = resolveChoice(choice, openedAt, now);
  if ('error' in cur) return false;
  return inc.fromMs <= cur.fromMs && inc.toMs >= cur.toMs && (inc.fromMs < cur.fromMs || inc.toMs > cur.toMs);
}

/** Resolve the choice for display (label, sliding). */
export function resolveChoice(choice: CanvasWindowChoice, openedAt: string | undefined, now: number = Date.now()): ResolvedWindow | { error: string } {
  if (isPreset(choice) && choice === 'incident') return incidentWindow(openedAt, now);
  return parseWindow(requestWindowFor(choice, openedAt, now), now);
}

function isView(v: unknown): v is CanvasView {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  const win = o.window;
  const winOk = typeof win === 'string' ? WINDOW_PRESETS.some((p) => p.key === win) : Boolean(win && typeof (win as { from?: unknown }).from === 'string' && typeof (win as { to?: unknown }).to === 'string');
  return o.v === 1 && winOk && typeof o.live === 'boolean' && LIVE_INTERVALS.some((i) => i.ms === o.intervalMs);
}

export function loadView(key: string): CanvasView {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
    if (!raw) return DEFAULT_VIEW;
    const parsed = JSON.parse(raw) as unknown;
    return isView(parsed) ? parsed : DEFAULT_VIEW;
  } catch {
    return DEFAULT_VIEW;
  }
}

export function saveView(key: string, view: CanvasView): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(key, JSON.stringify(view));
  } catch {
    /* private mode etc. */
  }
}

export function withWindow(view: CanvasView, window: CanvasWindowChoice): CanvasView {
  return { ...view, window };
}
export function withLive(view: CanvasView, live: boolean, intervalMs?: LiveInterval): CanvasView {
  return { ...view, live, intervalMs: intervalMs ?? view.intervalMs };
}
