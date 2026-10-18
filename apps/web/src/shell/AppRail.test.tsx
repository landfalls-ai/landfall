// AppRail.test.tsx — no prior test existed for the rail. Added with the brand
// pass because that pass changes the two things about this component that are
// silently breakable: the ORDER of the destinations and the org identity's
// markup. Jest + renderToStaticMarkup, no jsdom (this app's convention); the
// modules that reach `../../api` (which uses `import.meta`) are mocked.
//
// Rewritten for specs/20261018-ui-overhaul (T031, T032): destinations in three groups,
// "Your settings" and the other account items in the avatar's menu, icon-only labels in
// Tooltips, an automatic width that follows the viewport and the room, and a phone bar of
// four. There is no window in these tests beyond the polyfill in jest.setup.ts, so the
// viewport is set through `window.innerWidth` and the stored mode through `localStorage`.
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRail } from './AppRail';
import { accountMenuItems } from './accountMenu';
import { MoreSheet } from './MoreSheet';
import { moreItems, phoneBarItems, railGroups } from './railNav';

jest.mock('../app/useCurrentUser', () => ({
  useCurrentUser: () => ({ available: true, initials: 'JP', name: 'Jonathan' }),
}));
jest.mock('../features/org/useOrgName', () => ({ useOrgName: () => 'Northwind Traders' }));
let mockRole: { role: string | null; isAdmin: boolean; isLoading: boolean; ready: boolean } = { role: 'owner', isAdmin: true, isLoading: false, ready: true };
jest.mock('../app/useMyRole', () => ({ useMyRole: () => mockRole }));
jest.mock('../app/navigate', () => ({ navigate: jest.fn(), handleLinkClick: jest.fn() }));
jest.mock('./OrgSwitcher', () => ({ OrgSwitcher: () => null, signOut: jest.fn() }));

const win = window as unknown as { innerWidth: number };
const ADMIN = { role: 'owner', isAdmin: true, isLoading: false, ready: true };
const MEMBER = { role: 'responder', isAdmin: false, isLoading: false, ready: true };

function render(props: Parameters<typeof AppRail>[0] = { slug: 'acme' }): string {
  return renderToStaticMarkup(<AppRail {...props} />);
}

/** Index of each label's text in the markup, in the order given; -1 when absent. */
function positions(html: string, labels: string[]): number[] {
  return labels.map((label) => html.indexOf(`>${label}</span>`));
}

beforeEach(() => {
  mockRole = ADMIN;
  win.innerWidth = 1440;
  window.localStorage.clear();
});

describe('AppRail destinations', () => {
  it('orders them Home, Incidents, On-call, Integrations, Company second brain, Architecture, Settings', () => {
    const html = render();
    const order = positions(html, ['Home', 'Incidents', 'On-call', 'Integrations', 'Company second brain', 'Architecture', 'Settings']);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('draws every destination as a stroked icon: no Unicode glyph and no character sprite', () => {
    const html = render();
    // Home, Incidents, On-call, Integrations, Company second brain, Architecture, Settings.
    expect(html.match(/class="rail-icon"/g)).toHaveLength(7);
    expect(html).toContain('stroke="currentColor"');
    expect(html).not.toContain('rail-icon--figure');
    expect(html).not.toContain('<img');
    for (const glyph of ['⌂', '⚠', '⇄', '⚙', '◈']) {
      expect(html).not.toContain(glyph);
    }
  });

  it('names the memory destination Company second brain, in full', () => {
    const html = render();
    expect(html).toContain('aria-label="Company second brain"');
    expect(html).toContain('>Company second brain</span>');
    expect(html).not.toContain('Grandbo');
  });

  it('marks the active destination', () => {
    expect(render({ slug: 'acme', section: 'grandbo' })).toContain('rail-link--active');
  });

  it('gives every link an accessible name, expanded or not', () => {
    for (const html of [render(), render({ slug: 'acme', inRoom: true })]) {
      for (const label of ['Home', 'Incidents', 'On-call', 'Integrations', 'Company second brain', 'Architecture', 'Settings']) {
        expect(html).toContain(`aria-label="${label}"`);
      }
    }
  });
});

describe('AppRail groups', () => {
  it('names Operate, Know and Admin when expanded, as groups', () => {
    const html = render();
    for (const label of ['Operate', 'Know', 'Admin']) {
      expect(html).toContain(`role="group" aria-label="${label}"`);
      expect(html).toContain(`>${label}</span>`);
    }
    expect(positions(html, ['Operate', 'Know', 'Admin']).every((i, n, all) => i >= 0 && (n === 0 || i > all[n - 1]))).toBe(true);
  });

  it('holds the right destinations in each group', () => {
    const groups = railGroups('acme', true);
    expect(groups.map((g) => [g.id, g.items.map((d) => d.label)])).toEqual([
      ['operate', ['Home', 'Incidents', 'On-call']],
      ['know', ['Integrations', 'Company second brain', 'Architecture']],
      ['admin', ['Settings']],
    ]);
  });

  it('leaves the Admin group out for a member', () => {
    mockRole = MEMBER;
    const html = render();
    expect(html).not.toContain('aria-label="Admin"');
    expect(html).not.toContain('>Admin</span>');
    expect(railGroups('acme', false).map((g) => g.id)).toEqual(['operate', 'know']);
  });

  it('shows no group labels in the icon rail, only the groups', () => {
    const html = render({ slug: 'acme', inRoom: true });
    expect(html).toContain('rail--collapsed');
    expect(html).toContain('role="group" aria-label="Know"');
    expect(html).not.toContain('rail-group-label');
  });
});

describe('AppRail width', () => {
  it('is expanded on a page at 1440px', () => {
    expect(render()).toContain('rail--expanded');
  });

  it('is icons only in a room at 1440px, with no visible label', () => {
    const html = render({ slug: 'acme', inRoom: true });
    expect(html).toContain('rail--collapsed');
    expect(html).not.toContain('class="rail-label"');
    expect(html).toContain('aria-label="Home"');
  });

  it('is expanded in a room from 1600px', () => {
    win.innerWidth = 1600;
    expect(render({ slug: 'acme', inRoom: true })).toContain('rail--expanded');
  });

  it('is icons only on a page at 1024px', () => {
    win.innerWidth = 1024;
    expect(render()).toContain('rail--collapsed');
  });

  it('keeps an explicit choice at any width: expanded in a room and at 1024px', () => {
    window.localStorage.setItem('landfall.railExpanded', '1');
    expect(render({ slug: 'acme', inRoom: true })).toContain('rail--expanded');
    win.innerWidth = 1024;
    expect(render()).toContain('rail--expanded');
  });

  it('keeps an explicit choice at any width: collapsed on a page at 1440px', () => {
    window.localStorage.setItem('landfall.railExpanded', '0');
    expect(render()).toContain('rail--collapsed');
  });

  it('offers the toggle, named for what it does', () => {
    expect(render()).toContain('Collapse sidebar');
    expect(render({ slug: 'acme', inRoom: true })).toContain('Expand sidebar');
  });
});

describe('AppRail account', () => {
  it('no longer lists Your settings as a rail destination', () => {
    const html = render();
    expect(html).not.toContain('>Your settings</span>');
    expect(html).not.toContain('aria-label="Your settings"');
    expect(html).not.toContain('me=1');
  });

  it('puts an account menu on the avatar: initials, a menu popup, a name', () => {
    const html = render();
    expect(html).toContain('class="rail-avatar"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-label="Account menu, Jonathan"');
    expect(html).toContain('>JP</span>');
  });

  it('highlights the avatar, not a link, while Your settings is open', () => {
    const html = render({ slug: 'acme', section: 'me' });
    expect(html).toContain('rail-avatar rail-avatar--active');
    expect(html).toMatch(/<button[^>]*aria-current="page"[^>]*class="rail-avatar rail-avatar--active"|<button[^>]*class="rail-avatar rail-avatar--active"[^>]*aria-current="page"/);
    expect(html).not.toContain('rail-link--active');
  });

  it('lists Your settings, the theme to switch to, switch organization and sign out', () => {
    const items = accountMenuItems({
      openSettings: jest.fn(),
      themeLabel: 'Dark theme',
      toggleTheme: jest.fn(),
      switchOrganization: jest.fn(),
      signOut: jest.fn(),
    });
    expect(items.map((i) => i.label)).toEqual(['Your settings', 'Dark theme', 'Switch organization', 'Sign out']);
    expect(items.find((i) => i.id === 'sign-out')?.separatorBefore).toBe(true);
  });

  it('offers "Sidebar: automatic" only while the sidebar is pinned', () => {
    const base = {
      openSettings: jest.fn(),
      themeLabel: 'Light theme' as const,
      toggleTheme: jest.fn(),
      switchOrganization: jest.fn(),
      signOut: jest.fn(),
    };
    expect(accountMenuItems(base).map((i) => i.label)).not.toContain('Sidebar: automatic');
    const pinned = accountMenuItems({ ...base, sidebarAutomatic: jest.fn() });
    expect(pinned.map((i) => i.label)).toEqual(['Your settings', 'Light theme', 'Sidebar: automatic', 'Switch organization', 'Sign out']);
  });

  it('runs the action each item names', () => {
    const openSettings = jest.fn();
    const toggleTheme = jest.fn();
    const sidebarAutomatic = jest.fn();
    const switchOrganization = jest.fn();
    const signOut = jest.fn();
    const items = accountMenuItems({ openSettings, themeLabel: 'Dark theme', toggleTheme, sidebarAutomatic, switchOrganization, signOut });
    for (const item of items) item.onSelect();
    for (const fn of [openSettings, toggleTheme, sidebarAutomatic, switchOrganization, signOut]) expect(fn).toHaveBeenCalledTimes(1);
  });

  it('leaves Your settings out when there is no signed-in user to own one', () => {
    const items = accountMenuItems({
      openSettings: jest.fn(),
      themeLabel: 'Dark theme',
      toggleTheme: jest.fn(),
      switchOrganization: jest.fn(),
      signOut: jest.fn(),
      noSettings: true,
    });
    expect(items.map((i) => i.label)).not.toContain('Your settings');
  });
});

describe('AppRail on a phone', () => {
  beforeEach(() => {
    win.innerWidth = 390;
  });

  it('is a bottom bar of exactly four items: Home, Incidents, On-call and More', () => {
    const html = render();
    expect(html).toContain('rail rail--phone');
    expect(html.match(/class="rail-link[ "]/g)).toHaveLength(4);
    expect(positions(html, ['Home', 'Incidents', 'On-call', 'More']).every((i, n, all) => i >= 0 && (n === 0 || i > all[n - 1]))).toBe(true);
    for (const absent of ['Integrations', 'Company second brain', 'Architecture', 'Settings', 'Your settings']) {
      expect(html).not.toContain(`>${absent}</span>`);
    }
  });

  it('carries no desktop chrome: no toggle, no org button, no avatar, no group names', () => {
    const html = render();
    for (const absent of ['rail-toggle', 'rail-org', 'rail-avatar', 'rail-group']) expect(html).not.toContain(absent);
  });

  it('sets no fixed width on any item (each takes an equal share)', () => {
    expect(render()).not.toMatch(/style="[^"]*width/);
  });

  it('opens a dialog from More', () => {
    const html = render();
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/);
  });

  it('lights More while a destination behind it is open', () => {
    expect(render({ slug: 'acme', section: 'architecture' })).toContain('rail-link rail-more rail-link--active');
    expect(render({ slug: 'acme', section: 'me' })).toContain('rail-link rail-more rail-link--active');
    expect(render({ slug: 'acme', section: 'incidents' })).not.toContain('rail-more rail-link--active');
  });

  it('is a phone bar even for a person who pinned the sidebar open', () => {
    window.localStorage.setItem('landfall.railExpanded', '1');
    expect(render()).toContain('rail--phone');
  });

  it('splits the destinations between the bar and the sheet without losing or repeating any', () => {
    const groups = railGroups('acme', true);
    expect(phoneBarItems(groups).map((d) => d.label)).toEqual(['Home', 'Incidents', 'On-call']);
    expect(moreItems(groups).map((d) => d.label)).toEqual(['Integrations', 'Company second brain', 'Architecture', 'Settings']);
    expect(moreItems(railGroups('acme', false)).map((d) => d.label)).toEqual(['Integrations', 'Company second brain', 'Architecture']);
  });
});

describe('MoreSheet', () => {
  const groups = railGroups('acme', true);
  const account = accountMenuItems({
    openSettings: jest.fn(),
    themeLabel: 'Dark theme',
    toggleTheme: jest.fn(),
    switchOrganization: jest.fn(),
    signOut: jest.fn(),
  });
  const sheet = (open: boolean, active: Parameters<typeof MoreSheet>[0]['active'] = null): string =>
    renderToStaticMarkup(<MoreSheet open={open} onOpenChange={jest.fn()} destinations={moreItems(groups)} active={active} account={account} />);

  it('renders nothing while closed', () => {
    expect(sheet(false)).toBe('');
  });

  it('lists the other destinations, then Your settings, the theme, switch organization and sign out', () => {
    const html = sheet(true);
    expect(html).toContain('role="dialog"');
    const order = ['Integrations', 'Company second brain', 'Architecture', 'Settings', 'Your settings', 'Dark theme', 'Switch organization', 'Sign out'].map((label) =>
      html.indexOf(`>${label}</span>`),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('marks the open destination', () => {
    expect(sheet(true, 'architecture')).toContain('aria-current="page"');
    expect(sheet(true, null)).not.toContain('aria-current');
  });
});

describe('AppRail org identity', () => {
  it('shows the full org name alongside the monogram mark', () => {
    const html = render();
    expect(html).toContain('Northwind Traders');
    expect(html).toContain('rail-org-name');
    // The monogram is kept as the compact mark, not replaced by the name.
    expect(html).toContain('>NT<');
  });

  it('keeps the monogram and a screen-reader name when the rail is icons only', () => {
    const html = render({ slug: 'acme', inRoom: true });
    expect(html).toContain('>NT<');
    expect(html).not.toContain('rail-org-name');
    expect(html).toContain('Northwind Traders, switch organization');
  });

  it('prefers an explicitly passed name over the resolved one', () => {
    expect(render({ slug: 'acme', orgName: 'Acme Corp' })).toContain('Acme Corp');
  });

  it('ignores a blank override and keeps the resolved name', () => {
    expect(render({ slug: 'acme', orgName: '   ' })).toContain('Northwind Traders');
  });
});

// Feature 20260904-091743: organization Settings is for owners and admins.
describe('AppRail settings scoping (feature 20260904-091743)', () => {
  it('hides the organization Settings entry from a member who is not an admin, keeps Your settings in the account menu', () => {
    mockRole = MEMBER;
    const html = render();
    expect(html).not.toContain('>Settings</span>');
    expect(html).toContain('aria-label="Account menu, Jonathan"');
  });
  it('shows the Settings entry to an admin', () => {
    mockRole = { role: 'admin', isAdmin: true, isLoading: false, ready: true };
    expect(render()).toContain('>Settings</span>');
  });
});
