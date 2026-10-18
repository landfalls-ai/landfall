// YourSettingsPage.test.tsx — the page around the four tabs (specs/20261018-ui-overhaul, review-phase-4
// finding 35). The tabs are the design system's link-mode strip (not the old `.od-tabs`), the identity
// line sits under the bar so the title keeps its width at 390px, and a click on a tab goes through the
// host's client-side navigation. The four panels are stubbed: each has its own suite
// (`features/settings/yourSettings.test.tsx`). String render for the markup, `testing/hostNode` for the click.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { configureWarRoomUi, warRoomHost } from '@landfall/warroom-ui';

jest.mock('../features/settings/ProfileSettings', () => ({ ProfilePanel: () => <div data-testid="panel-profile" /> }));
jest.mock('../features/settings/ContactSettings', () => ({ ContactSettings: () => <div data-testid="panel-contact" /> }));
jest.mock('../features/settings/ConnectedAssistants', () => ({ ConnectedAssistants: () => <div data-testid="panel-assistants" /> }));
jest.mock('../features/settings/ApiKeys', () => ({ ApiKeys: () => <div data-testid="panel-api-keys" /> }));

import { YourSettingsPage, yourSettingsMeta } from './YourSettingsPage';
import { href } from '../host';
import { byTag, byTestId, click, installHostGlobals, mountOn, unmount, type Mounted } from '../testing/hostNode';

const SLUG = 'acme';
const LABELS = ['Profile', 'Contact', 'Connected assistants', 'API keys'];

function client(): QueryClient {
  const c = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  c.setQueryData(['me'], { displayName: 'Ada Lovelace', email: 'ada@example.test', analyticsId: null, sessionOrganization: { slug: SLUG, name: 'Acme Corporation' } });
  c.setQueryData(['my-organizations'], [{ slug: SLUG, name: 'Acme Corporation', role: 'responder' }]);
  return c;
}

const page = (tab?: string | null): React.ReactElement => (
  <QueryClientProvider client={client()}>
    <YourSettingsPage slug={SLUG} tab={tab} />
  </QueryClientProvider>
);
const render = (tab?: string | null): string => renderToStaticMarkup(page(tab));
const escaped = (url: string): string => url.replace(/&/g, '&amp;');
/** The tab links inside the strip, in order: [href, label, current?]. */
function tabLinks(html: string): Array<[string, string, boolean]> {
  const nav = /<nav aria-label="Your settings"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
  return [...nav.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => [
    /href="([^"]*)"/.exec(m[1])?.[1] ?? '',
    m[2].replace(/<[^>]*>/g, ''),
    m[1].includes('aria-current="page"'),
  ]);
}

describe('yourSettingsMeta', () => {
  it('names the person, the organization and the role', () => {
    expect(yourSettingsMeta('Ada Lovelace', 'Acme Corporation', 'Responder')).toBe('Ada Lovelace · Acme Corporation · Responder');
  });
  it('says "You" while the name is not known', () => {
    expect(yourSettingsMeta('', 'acme', 'Member')).toBe('You · acme · Member');
  });
});

describe('YourSettingsPage markup', () => {
  it('has the bare title in the bar and the identity line under it, not beside it', () => {
    const html = render('profile');
    const header = /<header[\s\S]*?<\/header>/.exec(html)?.[0] ?? '';
    expect(header).toContain('<h1 class="ds-page-title">Your settings</h1>');
    expect(header).not.toContain('ds-page-meta');
    expect(header).not.toContain('Ada Lovelace');
    const meta = /<p class="ys-meta" data-testid="your-settings-role">([^<]*)<\/p>/.exec(html);
    expect(meta?.[1]).toBe('Ada Lovelace · Acme Corporation · Responder');
    expect(html.indexOf('ys-meta')).toBeGreaterThan(html.indexOf('</header>'));
  });

  it('draws the tabs with the design system strip in link mode, not the old od-tabs', () => {
    const html = render('contact');
    expect(html).not.toContain('od-tabs');
    expect(html).not.toContain('od-tab');
    expect(html).toContain('ds-tabs ds-tabs--line ds-tabs--scroll ys-tabs');
    expect(tabLinks(html).map(([, label]) => label)).toEqual(LABELS);
    // Every tab is an address, so a new-tab click and a copied link both work.
    expect(tabLinks(html).map(([url]) => url)).toEqual(
      (['profile', 'contact', 'assistants', 'api-keys'] as const).map((id) => escaped(href.me(SLUG, id))),
    );
  });

  it('marks the open tab as the current page, and only that one', () => {
    for (const [tab, label] of [['profile', 'Profile'], ['contact', 'Contact'], ['assistants', 'Connected assistants'], ['api-keys', 'API keys']]) {
      const current = tabLinks(render(tab)).filter(([, , on]) => on).map(([, l]) => l);
      expect(current).toEqual([label]);
    }
  });

  it('opens Profile for no tab or one it does not know', () => {
    for (const tab of [undefined, null, '', 'billing']) {
      const html = render(tab);
      expect(tabLinks(html).filter(([, , on]) => on).map(([, l]) => l)).toEqual(['Profile']);
      expect(html).toContain('data-testid="panel-profile"');
    }
  });

  it('shows the one panel of the open tab', () => {
    const panels = (tab: string): string[] => [...render(tab).matchAll(/data-testid="(panel-[a-z-]+)"/g)].map((m) => m[1]);
    expect(panels('profile')).toEqual(['panel-profile']);
    expect(panels('contact')).toEqual(['panel-contact']);
    expect(panels('assistants')).toEqual(['panel-assistants']);
    expect(panels('api-keys')).toEqual(['panel-api-keys']);
  });
});

describe('YourSettingsPage navigation', () => {
  let mounted: Mounted | null = null;
  const base = warRoomHost();
  beforeAll(installHostGlobals);
  afterEach(async () => {
    configureWarRoomUi(base);
    await unmount(mounted);
    mounted = null;
  });

  it('sends a click on a tab through the host\'s client-side navigation, with that tab\'s address', async () => {
    const hostClick = jest.fn();
    configureWarRoomUi({ ...base, handleLinkClick: hostClick });
    mounted = await mountOn(page('profile'));
    const nav = byTag(mounted.container, 'nav').find((n) => n.getAttribute('aria-label') === 'Your settings')!;
    const links = byTag(nav, 'a');
    expect(links.map((a) => a.textContent)).toEqual(LABELS);

    await click(links[1]);
    expect(hostClick).toHaveBeenCalledTimes(1);
    expect(hostClick.mock.calls[0][1]).toBe(href.me(SLUG, 'contact'));
    expect(byTestId(mounted.container, 'your-settings-role')?.textContent).toBe('Ada Lovelace · Acme Corporation · Responder');
  });
});
