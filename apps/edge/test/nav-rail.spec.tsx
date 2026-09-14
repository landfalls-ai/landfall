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

describe('NavRail — seven destinations in web order, then Attach', () => {
  it('lists Home, Incidents, Integrations, Grandbo, Architecture, Settings, Your settings, Attach', () => {
    expect(RAIL_ITEMS.map((i) => i.page)).toEqual(['home', 'incidents', 'integrations', 'grandbo', 'architecture', 'settings', 'me', 'attach']);
    expect(pagesIn(render(admin))).toEqual(['home', 'incidents', 'integrations', 'grandbo', 'architecture', 'settings', 'me', 'attach']);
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

  it('destinations not yet inside Edge are marked external and say so in the tooltip, not in prose', () => {
    const html = render(admin);
    expect(html).toMatch(/data-page="incidents"[^>]*data-external="true"/);
    expect(html).toContain('title="Incidents — opens on the web"');
    expect(html).not.toMatch(/data-page="home"[^>]*data-external/);
    expect(html).not.toMatch(/data-page="attach"[^>]*data-external/);
    expect(html).not.toContain('opens on the web</');
  });

  it('collapse is a data attribute the CSS reads, and the persisted default is expanded', () => {
    expect(render(admin)).toContain('data-expanded="true"');
    expect(render(admin, { page: 'home' }, { initialExpanded: false })).toContain('data-expanded="false"');
    expect(readRailExpanded()).toBe(true);
    expect(RAIL_STORAGE_KEY).toBe('landfall-edge:rail-expanded');
  });
});
