// CanvasToolbar — feature 20260921-102919 (research R13), reshaped by
// specs/20261018-ui-overhaul (T039, FR-016). String-rendered (no jsdom).
//
// The toolbar is one chip and a refresh icon, and renders NOTHING until a
// query-backed widget exists. Its controls live in the chip's popover, which a
// string render never opens, so the popover body is rendered open
// (`defaultOpen`, the seam the design-system overlays give tests): a custom
// window shows both datetime-local inputs pre-filled from the view, a preset
// shows none.
import { renderToStaticMarkup } from 'react-dom/server';
import { CanvasToolbar, toLocalInput, toolbarStatusLine, windowChipText } from './CanvasToolbar';
import type { CanvasView } from './state/canvasView';

const NOW = Date.parse('2026-09-21T12:00:00Z');
const noop = (): void => undefined;

function render(view: CanvasView, props: Partial<Parameters<typeof CanvasToolbar>[0]> = {}): string {
  return renderToStaticMarkup(
    <CanvasToolbar view={view} onWindow={noop} onLive={noop} onRefresh={noop} liveCount={2} now={NOW} openedAt="2026-09-21T09:00:00Z" defaultOpen {...props} />,
  );
}

/** The `value` of the datetime-local input carrying `ariaLabel`; React's server renderer orders attributes its own way, so the tag is found first and the value read out of it. */
function inputValue(html: string, ariaLabel: string): string | undefined {
  const tag = html.match(/<input[^>]*>/g)?.find((t) => t.includes('type="datetime-local"') && t.includes(`aria-label="${ariaLabel}"`));
  return tag ? /\svalue="([^"]*)"/.exec(tag)?.[1] : undefined;
}

describe('CanvasToolbar', () => {
  it('toLocalInput renders the local YYYY-MM-DDTHH:MM of an ISO time', () => {
    const d = new Date(2026, 8, 21, 9, 5);
    expect(toLocalInput(d.toISOString())).toBe('2026-09-21T09:05');
  });

  it('a custom window pre-fills both inputs', () => {
    const window = { from: '2026-09-21T09:30:00.000Z', to: '2026-09-21T10:45:00.000Z' };
    const html = render({ v: 1, window, live: false, intervalMs: 15_000 } as CanvasView);
    expect(inputValue(html, 'Window start')).toBe(toLocalInput(window.from));
    expect(inputValue(html, 'Window end')).toBe(toLocalInput(window.to));
    expect(html).toContain('<option value="custom" selected="">');
  });

  it('a preset shows no inputs', () => {
    const html = render({ v: 1, window: '1h', live: true, intervalMs: 15_000 } as CanvasView);
    expect(html).not.toContain('type="datetime-local"');
    expect(html).toContain('<option value="1h" selected="">');
  });
});

describe('CanvasToolbar: nothing until a live widget exists (FR-016)', () => {
  const view = { v: 1, window: 'incident', live: true, intervalMs: 15_000 } as CanvasView;

  it('renders nothing with no query-backed widget, even open', () => {
    expect(render(view, { liveCount: 0 })).toBe('');
  });

  it('renders the chip and the refresh icon once one exists', () => {
    const html = render(view, { defaultOpen: false });
    expect(html).toContain('data-testid="canvas-toolbar"');
    expect(html).toContain('data-testid="canvas-window-chip"');
    expect(html).toContain('Incident window');
    expect(html).toContain(' · live 15s');
    expect(html).toContain('aria-label="Refresh now"');
  });
});

describe('CanvasToolbar: one chip, one popover', () => {
  const view = { v: 1, window: 'incident', live: true, intervalMs: 15_000 } as CanvasView;

  it('names the window and the live cadence on the chip', () => {
    expect(windowChipText(view)).toEqual({ window: 'Incident window', live: 'live 15s' });
    expect(windowChipText({ ...view, window: '3h', intervalMs: 60_000 })).toEqual({ window: 'Last 3 hours', live: 'live 60s' });
    expect(windowChipText({ ...view, live: false })).toEqual({ window: 'Incident window', live: 'not live' });
    expect(windowChipText({ ...view, window: { from: 'a', to: 'b' } })).toMatchObject({ window: 'Custom range' });
  });

  it('holds the presets, Live and its interval, and the status line in a popover', () => {
    const html = render(view, { fetchedAt: '2026-09-21T11:59:48Z' });
    expect(html).toContain('aria-label="Canvas time window"');
    for (const label of ['Incident window', 'Last 15 min', 'Last 1 hour', 'Last 24 hours', 'Custom…']) expect(html).toContain(label);
    expect(html).toContain('aria-label="Refresh interval"');
    expect(html).toContain('every 15s');
    expect(html).toContain('Updated 12s ago · 2 live widgets');
  });

  it('the popover is closed at rest, so the strip shows one chip', () => {
    const html = render(view, { defaultOpen: false });
    expect(html).not.toContain('aria-label="Refresh interval"');
    expect(html).not.toContain('Window start');
  });

  it('the refresh icon has an accessible name that carries the last update, and goes quiet while it runs', () => {
    expect(render(view, { defaultOpen: false, fetchedAt: '2026-09-21T11:59:48Z' })).toContain('aria-label="Refresh now, updated 12s ago"');
    const busy = render(view, { defaultOpen: false, fetching: true });
    expect(busy).toContain('aria-label="Refreshing"');
    expect(busy).toMatch(/<button[^>]*disabled=""/);
  });

  it('the status line says it has not refreshed yet, counts widgets, and has no stale text at zero', () => {
    expect(toolbarStatusLine(false, undefined, 1, NOW)).toBe('Not refreshed yet · 1 live widget');
    expect(toolbarStatusLine(true, '2026-09-21T11:59:48Z', 3, NOW)).toBe('Refreshing… · 3 live widgets');
    expect(render(view, { liveCount: 0 })).not.toContain('Not refreshed yet');
  });

  it('uses no dashes in its copy', () => {
    expect(render(view, { fetchedAt: '2026-09-21T11:59:48Z' })).not.toContain('—');
  });
});
