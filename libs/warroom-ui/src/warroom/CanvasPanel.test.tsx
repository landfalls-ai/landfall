// CanvasPanel — feature 20260921-092354 (T025/T032). String-rendered like the
// rest of warroom-ui (no jsdom), so the assertions are about what the panel
// PUTS ON THE PAGE for a given state: every widget card carries one ⋯ menu,
// the status and remediation cards are never hidden, a hidden id leaves the
// wall and the `hidden (n)` control appears, and the info view renders inside
// the split row. Interactions run in the Playwright walkthrough.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CanvasPanel } from './CanvasPanel';
import type { WidgetVM } from '../widgets/types';
import { hiddenKey, saveHidden } from './state/canvasHidden';
import { layoutKey, saveLayout } from './state/canvasLayout';
import type { IncidentEvent } from '../api/incidents';
import { STATUS_WIDGET_ID } from '../widgets/statusOverlay';
import { REMEDIATION_WIDGET_ID, SUGGESTIONS_SECTION_ID } from './suggestions';

const SLUG = 'acme';
const INCIDENT = 'inc-1';
const vm = (id: string, title = `Card ${id}`): WidgetVM => ({ id, type: 'stat', title, status: 'rendered', data: { value: 1 } });

function render(widgets: WidgetVM[]): string {
  const qc = new QueryClient();
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <CanvasPanel slug={SLUG} incident={INCIDENT} widgets={widgets} events={[]} investigation="running" onStart={() => undefined} />
    </QueryClientProvider>,
  );
}

beforeEach(() => window.localStorage.clear());

describe('<CanvasPanel> widget menus and hidden set', () => {
  it('every widget card carries exactly one ⋯ menu trigger and no legacy action row', () => {
    const html = render([vm('a'), vm('b')]);
    expect((html.match(/data-widget-menu="/g) ?? []).length).toBe(2);
    expect(html).not.toContain('wg-actions');
    expect(html).not.toContain('⤢ expand');
  });

  it('a hidden widget leaves the wall and the hidden control counts it', () => {
    saveHidden(hiddenKey(SLUG, INCIDENT, 'shared'), { v: 1, ids: ['b'] });
    const html = render([vm('a'), vm('b', 'Latency p99')]);
    expect(html).toContain('data-widget-id="a"');
    expect(html).not.toContain('data-widget-id="b"');
    expect(html).toContain('data-testid="hidden-control"');
    expect(html).toContain('data-hidden-count="1"');
    expect(html).toContain('1 hidden widget');
  });

  it('no hidden control when nothing is hidden', () => {
    expect(render([vm('a')])).not.toContain('data-testid="hidden-control"');
  });

  it('the status and remediation cards ignore a saved hidden entry (FR-025)', () => {
    saveHidden(hiddenKey(SLUG, INCIDENT, 'shared'), { v: 1, ids: [STATUS_WIDGET_ID, REMEDIATION_WIDGET_ID, 'x'] });
    const html = render([
      { ...vm(STATUS_WIDGET_ID, 'Investigation status'), type: 'logView', data: { lines: [] } },
      { ...vm(REMEDIATION_WIDGET_ID, 'Remediation'), type: 'logView', data: { lines: [] } },
      vm('x'),
    ]);
    expect(html).toContain(`data-widget-id="${STATUS_WIDGET_ID}"`);
    expect(html).toContain(`data-widget-id="${REMEDIATION_WIDGET_ID}"`);
    expect(html).not.toContain('data-widget-id="x"');
    expect(html).toContain('data-hidden-count="1"');
  });

  it('the wall sits inside the split row that hosts the docked info panel', () => {
    const html = render([vm('a')]);
    expect(html).toContain('class="wr-canvas-split"');
    expect(html).toContain('class="wr-wall-col"');
    expect(html).not.toContain('ds-sidepanel'); // closed at rest
  });
});

// feature 20260921-190000 (shared canvas wall, senior design review finding 5):
// the Share control is CanvasPanel's first write affordance, and the first to
// consult `canWrite` — FR-034's own property (`readOnlyRoom.test.tsx`: "not one
// control that would change the room's state"), scoped to this suite rather
// than folded into that shared cross-component file, which has no existing
// widget/layout fixture scaffolding for a full CanvasPanel render.
describe('<CanvasPanel> Share control and canWrite (FR-034)', () => {
  function renderReadOnly(widgets: WidgetVM[], readOnly: boolean): string {
    const qc = new QueryClient();
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <CanvasPanel slug={SLUG} incident={INCIDENT} widgets={widgets} events={[]} investigation="running" onStart={() => undefined} readOnly={readOnly} />
      </QueryClientProvider>,
    );
  }

  it('a writable viewer sees Share arrangement', () => {
    expect(renderReadOnly([vm('a')], false)).toContain('Share arrangement');
  });

  it('a read-only viewer sees no Share control at all — not disabled, absent', () => {
    const html = renderReadOnly([vm('a')], true);
    expect(html).not.toContain('Share arrangement');
    expect(html).not.toContain('wr-share-btn');
  });
});

// 2026-09-28: a viewer's own arrangement wins even when they made it before any
// share existed. String-rendered, so this is the FIRST render: what the panel
// shows the moment a share is already in the room, before any effect could
// apply it. Each case seeds storage directly, so what it covers is the
// load-time reading of a stored layout (`resolveAdoption`), the path a wall
// arranged on an older build takes. An edit made during the session is
// covered where it happens: `hooks/useSharedLayout.test.tsx` (drag, resize,
// reset) and `CanvasPanel.wallEdits.test.tsx` (hide, show, pin, unpin). The
// transition table itself is in `state/layoutAdoption.test.ts`.
describe('<CanvasPanel> a share already in the room, over a stored arrangement', () => {
  const shareBy = (displayName: string): IncidentEvent => ({
    seq: 12,
    type: 'canvas.layout.saved',
    payload: { scope: 'shared', layout: { v: 1, order: ['b', 'a'], size: {} }, displayName },
  });
  function renderWithShare(): string {
    const qc = new QueryClient();
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <CanvasPanel slug={SLUG} incident={INCIDENT} widgets={[vm('a'), vm('b')]} events={[shareBy('Maya')]} investigation="running" onStart={() => undefined} />
      </QueryClientProvider>,
    );
  }

  it('a stored order under no adoption record is offered the share, not overwritten', () => {
    saveLayout(layoutKey(SLUG, INCIDENT, 'shared'), { v: 1, order: ['a', 'b'], size: {} });
    const html = renderWithShare();
    expect(html).toContain('wr-layout-offer');
    expect(html).toContain('Maya shared a new arrangement.');
    expect(html).toContain('Use it');
    // Still their own order on the page.
    expect(html.indexOf('data-widget-id="a"')).toBeLessThan(html.indexOf('data-widget-id="b"'));
  });

  it('a stored card size alone, under no adoption record, is offered the share too', () => {
    saveLayout(layoutKey(SLUG, INCIDENT, 'shared'), { v: 1, order: [], size: { a: { span: 2 } } });
    expect(renderWithShare()).toContain('Maya shared a new arrangement.');
  });

  it('nothing stored gets no offer: the share is theirs to follow silently', () => {
    expect(renderWithShare()).not.toContain('wr-layout-offer');
  });
});

// 2026-09-28 (suggestions applied externally): the canvas Suggestions section
// is where the "Record as applied" control lives now. It exists whenever the
// room holds a suggestion, with or without Beacon's Remediation widget, and a
// read-only viewer sees it without the control.
describe('<CanvasPanel> Suggestions section', () => {
  const agentSuggestion = { seq: 4, type: 'edge.action.proposed', payload: { description: 'Drain the connection pool', humanActorId: 'u-2', displayName: 'Ravi IC' }, occurredAt: '2026-09-28T10:00:00Z' };
  function renderWith(opts: { widgets?: WidgetVM[]; readOnly?: boolean; onMarkApplied?: () => boolean }): string {
    const qc = new QueryClient();
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <CanvasPanel
          slug={SLUG}
          incident={INCIDENT}
          widgets={opts.widgets ?? []}
          events={[agentSuggestion]}
          investigation="idle"
          onStart={() => undefined}
          incidentOpen
          onMarkApplied={opts.onMarkApplied}
          readOnly={opts.readOnly}
        />
      </QueryClientProvider>,
    );
  }

  it("lists an agent's suggestion with the control even though Beacon never ran", () => {
    const html = renderWith({ onMarkApplied: () => true, readOnly: false });
    expect(html).not.toContain(`data-widget-id="${REMEDIATION_WIDGET_ID}"`);
    expect(html).toContain(`data-widget-id="${SUGGESTIONS_SECTION_ID}"`);
    expect(html).toContain('Drain the connection pool');
    expect(html).toContain('Record as applied');
    // The wall has no widgets, but the room is not empty.
    expect(html).toContain('No widgets yet.');
    expect(html).not.toContain('Nothing here yet.');
  });

  it('a read-only viewer sees the suggestions, never the control', () => {
    const html = renderWith({ onMarkApplied: () => true, readOnly: true });
    expect(html).toContain('Drain the connection pool');
    expect(html).not.toContain('Record as applied');
  });

  it("Beacon's Remediation widget no longer carries its own footer: one list, one control per suggestion", () => {
    const html = renderWith({
      onMarkApplied: () => true,
      readOnly: false,
      widgets: [{ ...vm(REMEDIATION_WIDGET_ID, 'Remediation'), type: 'logView', data: { lines: [] } }],
    });
    expect(html).not.toContain('remediation-footer');
    expect((html.match(/Record as applied/g) ?? []).length).toBe(1);
  });
});
