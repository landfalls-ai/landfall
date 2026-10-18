// incident-page.spec.tsx — the incident page, server-rendered with fixture
// props (specs/20260914-090029-edge-desktop-parity, T049; panel-navigation §2).
//
// `react-dom/server` runs no effects, so the lib's hooks render their
// loading state and the long-poll never starts: what is asserted is the
// COMPOSITION — header, room, canvas, the five tabs, the tab switch, the
// guest slot and the stale badge — not the data behind it.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { configureWarRoomUi } from '../../../libs/warroom-ui/src/host';
import { IncidentPage, formatIncidentDisplayId } from '../src/panel/ui/pages/IncidentPage';
import { EDGE_SENTINEL_ORIGIN } from '../src/panel/ui/transport';
import { destinationFromRoute, routeFor } from '../src/panel/ui/navigation';
import type { IncidentTab } from '../../../libs/warroom-ui/src/shared/IncidentSubTabs';

configureWarRoomUi({
  apiBase: EDGE_SENTINEL_ORIGIN,
  getAccessToken: () => null,
  href: {
    org: () => routeFor({ page: 'home' }),
    warroom: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'canvas' }),
    postmortem: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'postmortem' }),
    comms: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'comms' }),
    // The retired Status tab: Comms on its Sent view (specs/20261018-ui-overhaul, T044).
    status: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'comms', query: { view: 'sent' } }),
    context: (slug, incident) => routeFor({ page: 'incident', slug, incidentId: incident, tab: 'context' }),
  },
  transport: {
    request: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
    realtime: () => ({ on: () => undefined, emit: () => undefined, close: () => undefined }),
  },
});

function render(props: Partial<Parameters<typeof IncidentPage>[0]> = {}): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <IncidentPage
        slug="acme"
        incidentId="i1"
        tab="canvas"
        viewer={{ humanActorId: 'human-1', source: 'org' }}
        orgName="Acme"
        freshness={{ servedFrom: 'network', freshnessMs: 0, daemonDown: false }}
        onNavigateTab={() => undefined}
        {...props}
      />
    </QueryClientProvider>,
  );
}

describe('IncidentPage — the same room as the web (US2)', () => {
  it('renders the header, the chat column and the canvas', () => {
    const html = render();
    expect(html).toContain('data-testid="incident-page"');
    expect(html).toContain('wr-root');
    expect(html).toContain('wr-body');
    expect(html).toContain('wr-header');
    expect(html).toContain('wr-canvas');
  });

  it('every tab switch renders the right pane', () => {
    for (const tab of ['context', 'postmortem', 'comms'] as IncidentTab[]) {
      const html = render({ tab, ...(tab === 'context' ? {} : { doc: { note: 'Draft', children: <p data-testid="doc-body">The document</p> } }) });
      expect(html).toContain(`data-testid="${tab}-tab"`);
      expect(html).toContain('data-tab="' + tab + '"');
      if (tab === 'context') {
        expect(html).not.toContain('Opens on the web');
      } else {
        // A document view (Postmortem/Comms — `@landfall/org-ui`'s
        // pages through `OrgHost.docFrame`) renders in the column beside the
        // chat, its note on the tab strip.
        expect(html).toContain('data-testid="doc-body"');
        expect(html).toContain('doc-note');
        expect(html).not.toContain('Opens on the web');
      }
    }
    expect(render({ tab: 'canvas' })).not.toContain('-tab"');
  });

  it('the tab strip links every tab as an in-app route, never a real URL', () => {
    const html = render({ tab: 'context' });
    // The active tab is a `<span aria-current>`, the other three are links (four tabs since T044: Status merged into Comms).
    for (const tab of ['canvas', 'postmortem', 'comms'] as const) {
      expect(html).toContain(`href="${routeFor({ page: 'incident', slug: 'acme', incidentId: 'i1', tab }).replace(/&/g, '&amp;')}"`);
    }
    // The header's back link is `href.org()` plus the lib's own `&tab=` —
    // still an in-app route, never a real URL.
    const back = /href="(landfall-edge:[^"]*)">← Incidents/.exec(html)?.[1]?.replace(/&amp;/g, '&');
    expect(back).toBeDefined();
    // The web addresses it as `home&tab=incidents`; here that IS the Incidents destination.
    expect(destinationFromRoute(back!)).toEqual({ page: 'incidents' });
    expect(html).not.toContain('https://app.landfalls.ai');
    expect(html).not.toContain(EDGE_SENTINEL_ORIGIN);
  });

  it('a guest sees the sign-in line in the governance slot and cannot vote (FR-005)', () => {
    const guest = render({ tab: 'context', viewer: { humanActorId: 'guest-1', source: 'incident' } });
    expect(guest).toContain('data-explains="guest-governance"');
    expect(guest).toContain('Sign in to use this');
    const member = render({ tab: 'context' });
    expect(member).not.toContain('data-explains="guest-governance"');
  });

  it('shows the stale badge when the last read was mirror-served with age, and nothing while live', () => {
    const live = render();
    expect(live).not.toContain('Stale ·');
    const stale = render({ freshness: { servedFrom: 'mirror', freshnessMs: 65_000, daemonDown: false } });
    expect(stale).toContain('Stale ·');
    const down = render({ freshness: { servedFrom: null, freshnessMs: 0, daemonDown: true } });
    expect(down).toContain('Stale ·');
  });

  it('a followed room is mirror-served even when live: a current mirror read shows no badge', () => {
    // The daemon reports 0 while the room's socket is up (found live 2026-10-18:
    // every quiet, connected room read "Stale · 2m ago").
    expect(render({ freshness: { servedFrom: 'mirror', freshnessMs: 0, daemonDown: false } })).not.toContain('Stale ·');
    expect(render({ freshness: { servedFrom: 'mirror', freshnessMs: 3_000, daemonDown: false } })).not.toContain('Stale ·');
    expect(render({ freshness: { servedFrom: 'mirror', freshnessMs: 12_000, daemonDown: false } })).toContain('Stale ·');
  });

  it('never reads window.location and never names a token', () => {
    const { readFileSync } = jest.requireActual<typeof import('node:fs')>('node:fs');
    const source = readFileSync(require.resolve('../src/panel/ui/pages/IncidentPage.tsx'), 'utf8');
    // Code shapes, not words: the header comment names the things the page
    // must NOT do, and a match on prose would fail on the explanation.
    expect(source).not.toMatch(/window\.location\.|history\.(push|replace)State\(|getAccessToken\(|landfall\.accessToken/);
  });

  it('formats the display id without a raw id', () => {
    expect(formatIncidentDisplayId('Acme Corp', 42)).toBe('Acme Corp 42');
    expect(formatIncidentDisplayId(null, 42)).toBe('Incident 42');
    expect(formatIncidentDisplayId('Acme', null)).toBe('Acme');
  });
});
