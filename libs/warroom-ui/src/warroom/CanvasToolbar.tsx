// CanvasToolbar — feature 20260904-130050 (FR-009, FR-013, FR-015), reshaped by
// specs/20261018-ui-overhaul (T039, FR-016): the canvas's time window and refresh.
//
// It used to be a five-control row inside the scrolling wall that showed even on
// a canvas with nothing to refresh. Now it is ONE chip, "Incident window · live
// 15s", that opens a popover holding everything the row held (the presets, a
// custom range, Live and its interval, and the "updated 12s ago" status line),
// plus a refresh icon. Both ride the tab strip's trailing slot, outside the
// scrolling wall, so they stay reachable. It renders NOTHING until a
// query-backed widget exists (`liveCount > 0`): a window and a refresh button
// only mean something to a widget that is read for a window. Per-viewer state
// still comes from `useCanvasView`; this component holds none of it.
import React from 'react';
import { WINDOW_PRESETS, parseWindow } from '@landfall/widget-catalog';
import { IconButton, Popover } from '../ds';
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
  /** How many query-backed widgets are in the refresh cycle. Zero renders nothing. */
  liveCount: number;
  now?: number;
  /** Open the popover on first render. For tests and screenshots only. */
  defaultOpen?: boolean;
}

/** ISO → the `datetime-local` input's local `YYYY-MM-DDTHH:MM`. Exported for the toolbar's test. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The interval's short label ("15s"). */
function intervalLabel(ms: LiveInterval): string {
  return LIVE_INTERVALS.find((i) => i.ms === ms)?.label ?? `${Math.round(ms / 1000)}s`;
}

/** What the chip names: the window, and the live cadence while Live is on. */
export function windowChipText(view: CanvasView): { window: string; live: string } {
  const window = isPreset(view.window) ? (WINDOW_PRESETS.find((p) => p.key === view.window)?.label ?? 'Incident window') : 'Custom range';
  return { window, live: view.live ? `live ${intervalLabel(view.intervalMs)}` : 'not live' };
}

/** The status line inside the popover: refreshing, or how long ago, with the live widget count. */
export function toolbarStatusLine(fetching: boolean | undefined, fetchedAt: string | undefined, liveCount: number, now?: number): string {
  const when = fetching ? 'Refreshing…' : fetchedAt ? `Updated ${agoLabel(fetchedAt, now)}` : 'Not refreshed yet';
  return `${when} · ${liveCount} live widget${liveCount === 1 ? '' : 's'}`;
}

function RefreshGlyph(): React.ReactElement {
  return (
    <svg className="wr-toolbar-refresh-glyph" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M13.5 8a5.5 5.5 0 1 1-1.7-3.97" />
      <path d="M13.5 2.5v3h-3" />
    </svg>
  );
}

function ClockGlyph(): React.ReactElement {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4.5V8l2.25 1.5" />
    </svg>
  );
}

export function CanvasToolbar({ view, onWindow, onLive, onRefresh, openedAt, fetchedAt, fetching, liveCount, now, defaultOpen }: CanvasToolbarProps): React.ReactElement | null {
  const custom = !isPreset(view.window);
  const [editing, setEditing] = React.useState(false);
  const [from, setFrom] = React.useState(custom ? toLocalInput((view.window as { from: string }).from) : '');
  const [to, setTo] = React.useState(custom ? toLocalInput((view.window as { to: string }).to) : '');
  const [error, setError] = React.useState<string | null>(null);
  const resolved = resolveChoice(view.window, openedAt, now);
  // The select already names a preset and the inputs a custom range, so the resolved window is only
  // worth a line when it cannot be resolved at all.
  const windowError = 'error' in resolved ? resolved.error : null;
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

  // FR-016: nothing to read for a window, nothing to refresh, so nothing to show.
  // After the hooks above, which must run on every render.
  if (liveCount <= 0) return null;

  const apply = (): void => {
    const f = from ? new Date(from) : null;
    const t = to ? new Date(to) : null;
    if (!f || !t || Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) {
      setError('Pick both a start and an end.');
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

  const chip = windowChipText(view);
  const ago = fetchedAt ? agoLabel(fetchedAt, now) : '';
  const refreshLabel = fetching ? 'Refreshing' : ago ? `Refresh now, updated ${ago}` : 'Refresh now';

  return (
    <span className="wr-canvas-toolbar" role="group" aria-label="Canvas time window and refresh" data-testid="canvas-toolbar">
      <Popover
        label="Canvas time window"
        align="end"
        defaultOpen={defaultOpen}
        className="wr-toolbar-pop"
        trigger={
          <button type="button" className="wr-toolbar-chip" data-testid="canvas-window-chip" title="The time window the live widgets are read for" aria-label={`${chip.window}, ${chip.live}. Change the time window`}>
            <ClockGlyph />
            <span className="wr-toolbar-chip-window">{chip.window}</span>
            <span className="wr-toolbar-chip-live" data-live={view.live ? 'true' : 'false'}>
              {' · '}
              {chip.live}
            </span>
            <span className="wr-toolbar-chip-caret" aria-hidden="true">
              ▾
            </span>
          </button>
        }
      >
        <div className="wr-toolbar-pop-body">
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
              {error && (
                <span className="wr-toolbar-error" role="alert">
                  {error}
                </span>
              )}
            </span>
          )}
          {windowError && (
            <span className="wr-toolbar-error" role="alert">
              {windowError}
            </span>
          )}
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
          <span className="wr-toolbar-status" data-testid="canvas-toolbar-status">
            {toolbarStatusLine(fetching, fetchedAt, liveCount, now)}
          </span>
        </div>
      </Popover>
      <IconButton label={refreshLabel} className="wr-toolbar-refresh" data-fetching={fetching ? 'true' : undefined} onClick={onRefresh} disabled={fetching}>
        <RefreshGlyph />
      </IconButton>
    </span>
  );
}
