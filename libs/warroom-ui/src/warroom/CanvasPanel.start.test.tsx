// CanvasPanel.start.test.tsx — feature 20260921-101054 (T049, FR-027): the empty
// canvas's "Start investigation" call to action carries the "what do you
// suspect?" line, open from the start (the canvas has the room for it), and
// the gave-up state offers the retry through the same control as the header.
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

describe('<CanvasPanel> empty state — the suspicion line (FR-027)', () => {
  it('idle: the start control with the optional focus field open', () => {
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" />);
    expect(html).toContain('Start investigation');
    expect(html).toContain('data-testid="start-investigation"');
    expect(html).toContain(`placeholder="${START_FOCUS_PLACEHOLDER}"`);
  });

  it('archived and idle: no start control at all (#1132)', () => {
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="idle" archived />);
    expect(html).not.toContain('Start investigation');
    expect(html).not.toContain('wr-start-focus');
    expect(html).toContain('This incident is archived.');
  });

  it('gave up: the retry, closed until pressed', () => {
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="gaveup" />);
    expect(html).toContain('Investigate again');
    expect(html).not.toContain('wr-start-focus');
  });

  it('running: a status, not a button', () => {
    const html = renderToStaticMarkup(<CanvasPanel {...base} investigation="running" />);
    expect(html).toContain('Agent investigating');
    expect(html).not.toContain('Start investigation');
  });

  it('a pre-feature () => void handler still fits the prop', () => {
    const noArgs = (): void => undefined;
    expect(renderToStaticMarkup(<CanvasPanel {...base} onStart={noArgs} investigation="idle" />)).toContain('Start investigation');
  });
});
