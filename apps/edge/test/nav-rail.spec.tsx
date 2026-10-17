// nav-rail.spec.tsx — the shell's rail (specs/20260914-090029-edge-desktop-parity,
// T056; panel-navigation §1).
import { renderToStaticMarkup } from 'react-dom/server';

import { NavRail, RAIL_ITEMS, visibleRailItems, isAdmin, readRailExpanded, RAIL_STORAGE_KEY } from '../src/panel/ui/NavRail';
import type { Destination } from '../src/panel/ui/navigation';

const member = { signedIn: true, email: 'a@example.test', orgName: 'Acme Corp', orgSlug: 'acme', role: 'member' };
const admin = { ...member, role: 'admin' };

function render(session: typeof member | { signedIn: false }, destination: Destination = { page: 'home' }, extra: Partial<Parameters<typeof NavRail>[0]> = {}): string {
  return renderToStaticMarkup(
    <NavRail
      destination={destination}
      onNavigate={() => undefined}
      onOpenExternal={() => undefined}
      session={session}
      onOpenOrgSwitcher={() => undefined}
      initialExpanded
      {...extra}
    />,
  );
}

const pagesIn = (html: string): string[] => [...html.matchAll(/data-page="([a-z]+)"/g)].map((m) => m[1]!);

describe('NavRail — eight destinations in web order, then Attach', () => {
  it('lists Home, Incidents, On-call, Integrations, Grandbo, Architecture, Settings, Your settings, Attach', () => {
    expect(RAIL_ITEMS.map((i) => i.page)).toEqual(['home', 'incidents', 'oncall', 'integrations', 'grandbo', 'architecture', 'settings', 'me', 'attach']);
    expect(pagesIn(render(admin))).toEqual(['home', 'incidents', 'oncall', 'integrations', 'grandbo', 'architecture', 'settings', 'me', 'attach']);
  });

  it('Settings is for owners and admins only; every member gets Your settings', () => {
    expect(isAdmin(admin)).toBe(true);
    expect(isAdmin({ ...member, role: 'owner' })).toBe(true);
    expect(isAdmin(member)).toBe(false);
    expect(visibleRailItems(member).map((i) => i.page)).not.toContain('settings');
    expect(visibleRailItems(member).map((i) => i.page)).toContain('me');
    expect(pagesIn(render(member))).not.toContain('settings');
  });

  it('a guest (signed out, joined by link) gets Attach and a Sign in button, no org chrome', () => {
    const html = render({ signedIn: false }, { page: 'attach' }, { onSignIn: async () => undefined });
    expect(pagesIn(html)).toEqual(['attach']);
    expect(html).toContain('>Sign in<');
    expect(html).not.toContain('edge-nav-rail__footer');
  });

  it('the active item is derived from the destination; an open incident activates none', () => {
    expect(render(admin, { page: 'settings' })).toMatch(/data-page="settings" data-active="true"/);
    expect(render(admin, { page: 'incident', slug: 'acme', incidentId: 'i1', tab: 'canvas' })).not.toContain('data-active="true"');
  });

  it('every destination is inside Edge (US5): nothing is marked external, and the mechanism stays', () => {
    const html = render(admin);
    expect(html).not.toContain('data-external');
    expect(html).not.toContain('opens on the web');
    // The footer carries Landfall Edge's own settings (Settings… ⌘,).
    expect(html).toMatch(/data-page="app-settings"/);
  });

  it('collapse is a data attribute the CSS reads, and the persisted default is expanded', () => {
    expect(render(admin)).toContain('data-expanded="true"');
    expect(render(admin, { page: 'home' }, { initialExpanded: false })).toContain('data-expanded="false"');
    expect(readRailExpanded()).toBe(true);
    expect(RAIL_STORAGE_KEY).toBe('landfall-edge:rail-expanded');
  });
});
