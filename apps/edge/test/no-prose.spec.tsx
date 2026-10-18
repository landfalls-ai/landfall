// no-prose.spec.tsx — no paragraph of prose on any page
// (specs/20260914-090029-edge-desktop-parity, T059; panel-navigation §5;
// research R15; spec FR-021).
//
// Every page component is server-rendered with fixture props and its text
// nodes are measured: anything longer than 140 characters must sit inside a
// `[data-explains]` element (a popover, a sheet, a tooltip — an explanation
// the person asked for) or a `[data-content]` element (something the room or
// a person wrote, which is content, not chrome). A page that fails here has
// grown a paragraph, and the fix is a popover, not a shorter paragraph.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { configureWarRoomUi } from '../../../libs/warroom-ui/src/host';
import { Welcome } from '../src/panel/ui/Welcome';
import { NavRail } from '../src/panel/ui/NavRail';
import { Settings } from '../src/panel/ui/Settings';
import { OrgSwitcher } from '../src/panel/ui/OrgSwitcher';
import { GuardrailIndicator } from '../src/panel/ui/GuardrailIndicator';
import { IncidentPage } from '../src/panel/ui/pages/IncidentPage';
import { AttachPage } from '../src/panel/ui/pages/AttachPage';
import { EDGE_SENTINEL_ORIGIN } from '../src/panel/ui/transport';
import { routeFor } from '../src/panel/ui/navigation';

export const MAX_CHROME_TEXT = 140;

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

/**
 * Text nodes outside `[data-explains]`/`[data-content]` subtrees, from the
 * markup alone: a tiny tag walker rather than a DOM (no jsdom in this repo),
 * tracking the depth at which an exempt element opened.
 */
export function chromeTextNodes(html: string): string[] {
  const out: string[] = [];
  const tag = /<\/?([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g;
  let last = 0;
  let exemptDepth: number | null = null;
  let depth = 0;
  const VOID = new Set(['br', 'img', 'input', 'hr', 'meta', 'link']);
  for (const m of html.matchAll(tag)) {
    const text = html.slice(last, m.index).replace(/&[a-z#0-9]+;/g, 'x').trim();
    if (text && exemptDepth === null) out.push(text);
    last = m.index! + m[0].length;
    const closing = m[0].startsWith('</');
    const selfClosing = m[0].endsWith('/>') || VOID.has(m[1]!.toLowerCase());
    if (closing) {
      depth -= 1;
      if (exemptDepth !== null && depth < exemptDepth) exemptDepth = null;
    } else if (!selfClosing) {
      depth += 1;
      if (exemptDepth === null && /\sdata-(explains|content)(=|\s|$)/.test(m[2]!)) exemptDepth = depth;
    }
  }
  return out;
}

const session = { signedIn: true, email: 'a@example.test', orgName: 'Acme', orgSlug: 'acme', role: 'admin' };
const noop = async (): Promise<void> => undefined;

const PAGES: Record<string, () => string> = {
  Welcome: () => renderToStaticMarkup(<Welcome onSignIn={noop} onJoin={noop} />),
  NavRail: () =>
    renderToStaticMarkup(
      <NavRail destination={{ page: 'home' }} onNavigate={() => undefined} onOpenExternal={() => undefined} session={session} onOpenOrgSwitcher={() => undefined} initialExpanded />,
    ),
  Settings: () =>
    renderToStaticMarkup(
      <Settings session={session} config={{ apiBase: 'https://api.landfalls.ai', webBase: 'https://app.landfalls.ai', source: 'bundled' }} onSignIn={noop} onSignOut={noop} onOpenOrgSwitcher={() => undefined} />,
    ),
  'Settings (signed out)': () =>
    renderToStaticMarkup(<Settings session={{ signedIn: false }} config={undefined} onSignIn={noop} onSignOut={noop} onOpenOrgSwitcher={() => undefined} />),
  'OrgSwitcher (page)': () => renderToStaticMarkup(<OrgSwitcher session={session} onSwitched={noop} />),
  'OrgSwitcher (voluntary)': () => renderToStaticMarkup(<OrgSwitcher session={session} onClose={() => undefined} onSwitched={noop} />),
  GuardrailIndicator: () =>
    renderToStaticMarkup(<GuardrailIndicator guardrail={{ state: 'inactive', enforcement: 'advisory' }} daemonAbsent={false} />),
  AttachPage: () =>
    renderToStaticMarkup(
      <AttachPage
        views={[
          {
            harnessId: 'claude-code',
            displayName: 'Claude Code',
            installed: true,
            configPath: '/Users/me/.claude/settings.json',
            preconditions: [],
            options: [
              {
                tier: 'default',
                label: 'Default',
                summary: 'A sentence that is long enough to be prose if it ever escaped the sheet, which it must not, because tiles carry no copy at all.',
                tradeoffs: ['x'],
                selectable: true,
                measuredCaveats: [],
                recommended: true,
              },
            ],
          },
        ]}
        hosts={[]}
        icons={{}}
        ready
        daemonAbsent={false}
        onAttach={noop}
        onAttachHost={noop}
        onDetachHost={noop}
      />,
    ),
  'AttachPage (sheet open)': () =>
    renderToStaticMarkup(
      <AttachPage
        views={[
          {
            harnessId: 'claude-code',
            displayName: 'Claude Code',
            installed: true,
            configPath: '/Users/me/.claude/settings.json',
            preconditions: [],
            options: [
              {
                tier: 'default',
                label: 'Default',
                summary: 'A sentence that is long enough to be prose if it ever escaped the sheet, which it must not, because the sheet is the explanation surface.',
                tradeoffs: ['x'],
                selectable: true,
                measuredCaveats: [],
                recommended: true,
              },
            ],
          },
        ]}
        hosts={[]}
        icons={{}}
        ready
        daemonAbsent={false}
        onAttach={noop}
        onAttachHost={noop}
        onDetachHost={noop}
        initialSelection={{ kind: 'harness', harnessId: 'claude-code' }}
      />,
    ),
  IncidentPage: () =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <IncidentPage
          slug="acme"
          incidentId="i1"
          tab="canvas"
          viewer={{ humanActorId: 'h1', source: 'org' }}
          orgName="Acme"
          freshness={{ servedFrom: 'network', freshnessMs: 0, daemonDown: false }}
          onNavigateTab={() => undefined}
        />
      </QueryClientProvider>,
    ),
};

describe('no prose on any page (panel-navigation §5)', () => {
  for (const [name, render] of Object.entries(PAGES)) {
    it(`${name}: no text node over ${MAX_CHROME_TEXT} characters outside data-explains / data-content`, () => {
      const offenders = chromeTextNodes(render()).filter((t) => t.length > MAX_CHROME_TEXT);
      expect(offenders).toEqual([]);
    });
  }

  it('the walker sees through exempt subtrees and nothing else', () => {
    const html = '<div><p>short</p><div data-explains="x"><p>' + 'a'.repeat(200) + '</p></div><p>' + 'b'.repeat(150) + '</p></div>';
    const nodes = chromeTextNodes(html);
    expect(nodes).toEqual(['short', 'b'.repeat(150)]);
  });
});
