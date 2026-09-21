// CanvasToolbar — feature 20260921-102919 (research R13). String-rendered
// (no jsdom): a custom window shows both datetime-local inputs pre-filled
// from the view, a preset shows none.
import { renderToStaticMarkup } from 'react-dom/server';
import { CanvasToolbar, toLocalInput } from './CanvasToolbar';
import type { CanvasView } from './state/canvasView';

const NOW = Date.parse('2026-09-21T12:00:00Z');
const noop = (): void => undefined;

function render(view: CanvasView): string {
  return renderToStaticMarkup(<CanvasToolbar view={view} onWindow={noop} onLive={noop} onRefresh={noop} liveCount={2} now={NOW} openedAt="2026-09-21T09:00:00Z" />);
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
