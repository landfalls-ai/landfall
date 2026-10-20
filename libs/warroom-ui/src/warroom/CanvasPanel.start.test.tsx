// CanvasPanel.start.test.tsx — the empty canvas. Feature 20260921-101054 (T049, FR-027)
// gave it a "Start investigation" call to action carrying the "what do you suspect?" line;
// specs/20261018-ui-overhaul (T038, FR-015) took that button out, because the header
// holds the one copy and each action appears once on a screen. What remains: one line,
// the status of a run that is under way or ended, and the retry after a give-up.
// String-rendered (react-dom/server, no jsdom).
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { configureWarRoomUi, warRoomHost } from '../host';
import { CanvasPanel } from './CanvasPanel';
import { START_FOCUS_PLACEHOLDER } from './WarRoomHeader';

const base = {
  slug: 'acme',
  incident: 'inc-1',
  widgets: [],
  events: [],
  onStart: () => undefined,
};

// The sub-tab strip reads the governance query; a static render never
// subscribes, so an empty client is enough.
function renderToStaticMarkup(el: React.ReactElement): string {
  return render(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
}

beforeAll(() => {
  try {
    warRoomHost();
  } catch {
    configureWarRoomUi({} as Parameters<typeof configureWarRoomUi>[0]);
  }
});

describe('<CanvasPanel> empty state (T038)', () => {
  it('idle: one line, and no Start investigation or suspicion field (the header holds it)', () => {
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" />);
    expect(html).toContain('No widgets yet. Beacon adds them as it works.');
    expect(html).not.toContain('Start investigation');
    expect(html).not.toContain('data-testid="start-investigation"');
    expect(html).not.toContain(START_FOCUS_PLACEHOLDER);
    expect(html).not.toContain('Nothing here yet.');
    expect(html).not.toContain('Start the investigation');
  });

  it('a host whose header has no room for Start (a phone) can turn it on, with the optional focus field open', () => {
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" startInEmptyState />);
    expect(html).toContain('Start investigation');
    expect(html).toContain('data-testid="start-investigation"');
    expect(html).toContain(`placeholder="${START_FOCUS_PLACEHOLDER}"`);
  });

  it('archived and idle: no start control at all (#1132), even where it is turned on', () => {
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" archived startInEmptyState />);
    expect(html).not.toContain('Start investigation');
    expect(html).not.toContain('wr-start-focus');
    expect(html).toContain('This incident is archived.');
  });

  it('an ended demo says so plainly, with the one place to go next', () => {
    const practice = { seq: 0, type: 'demo.marked', payload: { practice: { scenario: 'x' } } };
    const guided = { seq: 0, type: 'demo.marked', payload: {} };
    expect(renderToStaticMarkup(<CanvasPanel {...base} events={[practice]} investigation="idle" archived />)).toContain(
      'Demo ended. Start another from Demo on the Incidents page.',
    );
    expect(renderToStaticMarkup(<CanvasPanel {...base} events={[guided]} investigation="idle" archived />)).toContain('Demo ended. Replay it from Home.');
  });

  it('gave up: the retry, closed until pressed', () => {
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="gaveup" />);
    expect(html).toContain('Investigate again');
    expect(html).toContain('Investigation ended. No root cause found.');
    expect(html).not.toContain('wr-start-focus');
    expect(html).not.toContain('—');
  });

  it('running: a status, not a button', () => {
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="running" />);
    expect(html).toContain('Agent investigating');
    expect(html).not.toContain('Start investigation');
  });

  it('a pre-feature () => void handler still fits the prop', () => {
    const noArgs = (): void => undefined;
    expect(renderToStaticMarkup(<CanvasPanel {...base} onStart={noArgs} investigation="idle" startInEmptyState />)).toContain('Start investigation');
  });
});

// T039: the canvas's helper byline ("Built by Beacon, ask in chat to reshape it" and its variants)
// is gone; the widget count is a badge on the Canvas tab, like Context's.
describe('the canvas no longer prints a byline (T039)', () => {
  it("a teammate's empty sub-investigation names no tool", () => {
    const sub = { humanActorId: 'u-omer', displayName: 'Omer', widgets: [], trail: [], artifacts: [] };
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" sub={sub} />);
    expect(html).toContain('Widgets their agent shares in this room show up here.');
    expect(html).not.toContain('post_widget');
  });

  it('prints none of the byline sentences, on an empty canvas or a full one', () => {
    const widgets = [
      { id: 'a', type: 'stat' as const, title: 'A', status: 'rendered' as const, data: { value: 1 } },
      { id: 'b', type: 'stat' as const, title: 'B', status: 'rendered' as const, data: { value: 2 } },
    ];
    for (const html of [
      renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" />),
      renderToStaticMarkup(<CanvasPanel {...base} widgets={widgets} investigation="running" />),
    ]) {
      expect(html).not.toContain('data-testid="canvas-byline"');
      expect(html).not.toContain('ask in chat to reshape it');
      expect(html).not.toContain('built by the agent');
      expect(html).not.toContain("Beacon's widgets and the ones people pin");
      expect(html).not.toContain('Widgets people pinned from their agents');
    }
  });

  it('shows the widget count as a badge on the Canvas tab, and none when there are no widgets', () => {
    const widgets = [
      { id: 'a', type: 'stat' as const, title: 'A', status: 'rendered' as const, data: { value: 1 } },
      { id: 'b', type: 'stat' as const, title: 'B', status: 'rendered' as const, data: { value: 2 } },
    ];
    const full = renderToStaticMarkup(<CanvasPanel {...base} widgets={widgets} investigation="running" />);
    expect(full).toMatch(/data-testid="canvas-tab-count"[^>]*><span class="wr-subtab-num">2<\/span>/);
    expect(full).not.toMatch(/>2 widgets</);
    expect(renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" />)).not.toContain('canvas-tab-count');
  });
});

// landfalls-ai/landfall#2408: starting a run is a write, so a viewer is offered no start control anywhere on the canvas.
describe('<CanvasPanel> start controls for a viewer who may not write', () => {
  it('shows the retry after a give-up to a member who may write, and not to a viewer', () => {
    const writer = renderToStaticMarkup(<CanvasPanel {...base} investigation="gaveup" readOnly={false} />);
    expect(writer).toContain('Investigate again');
    const viewer = renderToStaticMarkup(<CanvasPanel {...base} investigation="gaveup" readOnly />);
    expect(viewer).not.toContain('Investigate again');
    // The honest ending is still said.
    expect(viewer).toContain('Investigation ended. No root cause found.');
  });

  it('offers no Start investigation in the empty canvas, even where a host turns it on', () => {
    const viewer = renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" startInEmptyState readOnly />);
    expect(viewer).not.toContain('Start investigation');
    expect(viewer).not.toContain('data-testid="start-investigation"');
    const writer = renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" startInEmptyState readOnly={false} />);
    expect(writer).toContain('Start investigation');
  });
});
