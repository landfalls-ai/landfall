// IncidentSubTabs, specs/20261018-ui-overhaul (T039, T044). String-rendered (no jsdom).
//
//  - four tabs: Canvas, Context, Postmortem, Comms. `'status'` is still an IncidentTab for one
//    release and lights Comms;
//  - the Canvas tab can carry the widget count, as Context carries its waiting count;
//  - in one-pane mode the four tabs are `RoomPaneSwitch`'s, so the strip becomes a slim row of the
//    view's own controls (or nothing, when there are none).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { IncidentSubTabs, IncidentSubTabsView, tabFor, type IncidentTab } from './IncidentSubTabs';

const props = { slug: 'acme', incident: 'inc-1' };

function html(el: React.ReactElement): string {
  // The Context tab reads the governance query; a static render never subscribes.
  return render(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
}

describe('IncidentSubTabs: four tabs', () => {
  it('renders Canvas, Context, Postmortem and Comms, and no Status', () => {
    const out = html(<IncidentSubTabs {...props} active="canvas" />);
    expect(out).toContain('aria-label="Incident views"');
    for (const label of ['Canvas', 'Context', 'Postmortem', 'Comms']) expect(out).toContain(label);
    expect(out).not.toContain('>Status<');
    expect((out.match(/class="wr-subtab[ "]/g) ?? []).length).toBe(4);
  });

  it("an old 'status' tab lights Comms", () => {
    expect(tabFor('status')).toBe('comms');
    for (const tab of ['canvas', 'context', 'postmortem', 'comms'] as IncidentTab[]) expect(tabFor(tab)).toBe(tab);
    const out = html(<IncidentSubTabs {...props} active="status" />);
    expect(out).toMatch(/aria-current="page">Comms/);
  });

  it('puts the widget count on the Canvas tab, and nothing at zero', () => {
    const withCount = html(<IncidentSubTabs {...props} active="context" canvasCount={4} />);
    expect(withCount).toMatch(/data-testid="canvas-tab-count"[^>]*><span class="wr-subtab-num">4<\/span>/);
    expect(html(<IncidentSubTabs {...props} active="canvas" canvasCount={0} />)).not.toContain('canvas-tab-count');
    expect(html(<IncidentSubTabs {...props} active="canvas" />)).not.toContain('canvas-tab-count');
  });

  it('carries the trailing controls at the right end of the strip', () => {
    const out = html(<IncidentSubTabs {...props} active="canvas" trailing={<button type="button">chip</button>} />);
    expect(out.indexOf('wr-subtab-trailing')).toBeGreaterThan(out.indexOf('Comms'));
    expect(out).toContain('>chip<');
  });
});

describe('IncidentSubTabs: one-pane mode', () => {
  it('draws no tabs, because RoomPaneSwitch has them, and keeps the trailing controls in a slim row', () => {
    const out = html(<IncidentSubTabsView {...props} active="canvas" canvasCount={4} onePane trailing={<button type="button">chip</button>} />);
    expect(out).toContain('data-testid="subtabs-slim"');
    expect(out).toContain('wr-subtabs--slim');
    expect(out).toContain('>chip<');
    expect(out).not.toContain('aria-label="Incident views"');
    expect(out).not.toContain('wr-subtab wr-subtab');
    expect(out).not.toContain('Postmortem');
    expect(out).not.toContain('canvas-tab-count');
  });

  it('draws nothing at all when the view has no controls to keep', () => {
    expect(html(<IncidentSubTabsView {...props} active="canvas" onePane />)).toBe('');
  });

  it('keeps the slot a document tab portals into, even while it is empty', () => {
    const out = html(<IncidentSubTabsView {...props} active="comms" onePane trailingRef={() => undefined} />);
    expect(out).toContain('data-testid="subtabs-slim"');
    expect(out).toContain('class="wr-subtab-trailing"');
  });

  it('IncidentSubTabs reads the room width: an unmeasured room (0) shows the tabs', () => {
    expect(html(<IncidentSubTabs {...props} active="canvas" />)).toContain('aria-label="Incident views"');
  });
});
