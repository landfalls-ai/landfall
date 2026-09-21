// CanvasToolbar — feature 20260904-130050 (FR-009, FR-013, FR-015). ONE control
// row above the wall (the dataviz rule: filters in one row above the charts,
// date range first): the window presets + a custom range, the live toggle with
// its interval, a refresh-now button, and a muted status line. Standard form
// controls in the room's chrome; per-viewer state via `useCanvasView`.
import React from 'react';
import { WINDOW_PRESETS, parseWindow } from '@landfall/widget-catalog';
import { LIVE_INTERVALS, isPreset, resolveChoice, type CanvasView, type CanvasWindowChoice, type LiveInterval } from './state/canvasView';
import { agoLabel } from '../widgets/status';

export interface CanvasToolbarProps {
  view: CanvasView;
  onWindow: (w: CanvasWindowChoice) => void;
  onLive: (live: boolean, intervalMs?: LiveInterval) => void;
  onRefresh: () => void;
  /** When the incident opened (for the incident-window label). */
  openedAt?: string;
  fetchedAt?: string;
  fetching?: boolean;
  /** How many query-backed widgets are in the refresh cycle. */
  liveCount: number;
  now?: number;
}

/** ISO → the `datetime-local` input's local `YYYY-MM-DDTHH:MM`. Exported for the toolbar's test. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function CanvasToolbar({ view, onWindow, onLive, onRefresh, openedAt, fetchedAt, fetching, liveCount, now }: CanvasToolbarProps): React.ReactElement {
  const custom = !isPreset(view.window);
  const [editing, setEditing] = React.useState(false);
  const [from, setFrom] = React.useState(custom ? toLocalInput((view.window as { from: string }).from) : '');
  const [to, setTo] = React.useState(custom ? toLocalInput((view.window as { to: string }).to) : '');
  const [error, setError] = React.useState<string | null>(null);
  const resolved = resolveChoice(view.window, openedAt, now);
  const label = 'error' in resolved ? resolved.error : resolved.label;
  // Feature 20260921-102919 (research R13): the inputs were seeded once from
  // `view.window`; a window set elsewhere (a range link, the zoom-out path) must
  // show in them too, so re-seed whenever it changes while nobody is typing.
  const windowKey = custom ? `${(view.window as { from: string }).from}..${(view.window as { to: string }).to}` : (view.window as string);
  React.useEffect(() => {
    if (editing) return;
    if (custom) {
      setFrom(toLocalInput((view.window as { from: string }).from));
      setTo(toLocalInput((view.window as { to: string }).to));
    } else {
      setFrom('');
      setTo('');
    }
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- windowKey stands for view.window by value
  }, [windowKey, editing]);

  const apply = (): void => {
    const f = from ? new Date(from) : null;
    const t = to ? new Date(to) : null;
    if (!f || !t || Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) {
      setError('pick both a start and an end');
      return;
    }
    const w = { from: f.toISOString(), to: t.toISOString() };
    const parsed = parseWindow(w, now);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    setError(null);
    setEditing(false);
    onWindow(w);
  };

  return (
    <div className="wr-canvas-toolbar" role="group" aria-label="Canvas time window and refresh">
      <label className="wr-toolbar-field">
        <span className="wr-toolbar-label">Window</span>
        <select
          className="wr-toolbar-select"
          value={custom || editing ? 'custom' : (view.window as string)}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'custom') {
              setEditing(true);
              return;
            }
            setEditing(false);
            setError(null);
            onWindow(v as CanvasWindowChoice);
          }}
        >
          {WINDOW_PRESETS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </select>
      </label>
      {(editing || custom) && (
        <span className="wr-toolbar-custom">
          <input type="datetime-local" className="wr-toolbar-input" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Window start" />
          <span className="wr-toolbar-arrow">→</span>
          <input type="datetime-local" className="wr-toolbar-input" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Window end" />
          <button type="button" className="wr-toolbar-btn" onClick={apply}>
            Apply
          </button>
          {error && <span className="wr-toolbar-error">{error}</span>}
        </span>
      )}
      <span className="wr-toolbar-window" title="The window every query-backed widget is read for">
        {label}
      </span>
      <label className="wr-toolbar-field wr-toolbar-live">
        <input type="checkbox" checked={view.live} onChange={(e) => onLive(e.target.checked)} />
        <span className="wr-toolbar-label">Live</span>
        <select className="wr-toolbar-select" value={view.intervalMs} disabled={!view.live} onChange={(e) => onLive(true, Number(e.target.value) as LiveInterval)} aria-label="Refresh interval">
          {LIVE_INTERVALS.map((i) => (
            <option key={i.ms} value={i.ms}>
              every {i.label}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="wr-toolbar-btn" onClick={onRefresh} disabled={fetching} title="Re-query every widget now">
        ↻ Refresh now
      </button>
      <span className="wr-toolbar-status">
        {fetching ? 'refreshing…' : fetchedAt ? `updated ${agoLabel(fetchedAt, now)}` : 'not refreshed yet'}
        {` · ${liveCount} live widget${liveCount === 1 ? '' : 's'}`}
      </span>
    </div>
  );
}
