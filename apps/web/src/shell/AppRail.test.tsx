// AppRail.test.tsx — no prior test existed for the rail. Added with the brand
// pass because that pass changes the two things about this component that are
// silently breakable: the ORDER of the destinations and the org identity's
// markup. Jest + renderToStaticMarkup, no jsdom (this app's convention); the
// modules that reach `../../api` (which uses `import.meta`) are mocked.
import { renderToStaticMarkup } from 'react-dom/server';
import { AppRail } from './AppRail';

jest.mock('../app/useCurrentUser', () => ({
  useCurrentUser: () => ({ available: true, initials: 'JP', name: 'Jonathan' }),
}));
jest.mock('../features/org/useOrgName', () => ({ useOrgName: () => 'Northwind Traders' }));
let mockRole: { role: string | null; isAdmin: boolean; isLoading: boolean; ready: boolean } = { role: 'owner', isAdmin: true, isLoading: false, ready: true };
jest.mock('../app/useMyRole', () => ({ useMyRole: () => mockRole }));
jest.mock('../app/navigate', () => ({ navigate: jest.fn(), handleLinkClick: jest.fn() }));
jest.mock('./OrgSwitcher', () => ({ OrgSwitcher: () => null }));

function render(props: Parameters<typeof AppRail>[0] = { slug: 'acme' }): string {
  return renderToStaticMarkup(<AppRail {...props} />);
}

describe('AppRail destinations', () => {
  it('orders them Home, Incidents, Integrations, Grandbo, Architecture, Settings, Your settings', () => {
    mockRole = { role: 'owner', isAdmin: true, isLoading: false, ready: true };
    const html = render();
    const order = ['Home', 'Incidents', 'Integrations', 'Grandbo', 'Architecture', 'Settings', 'Your settings'].map((label) =>
      html.indexOf(`>${label}</span>`),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('draws each functional destination as a stroked icon, not a Unicode glyph', () => {
    const html = render();
    // RailIcons glyphs (Home/Integrations/Architecture/Settings/Your
    // settings). Incidents and Grandbo are <img> sprite crops, so they are
    // deliberately not counted here — they match `rail-icon rail-icon--figure`,
    // not a bare `rail-icon`.
    expect(html.match(/class="rail-icon"/g)).toHaveLength(5); // Home, Integrations, Architecture, Settings, Your settings
    expect(html).toContain('stroke="currentColor"');
    for (const glyph of ['⌂', '⚠', '⇄', '⚙', '◈']) {
      expect(html).not.toContain(glyph);
    }
  });

  it('gives Incidents and Grandbo sprite crops rather than drawn icons', () => {
    const html = render();
    expect(html.match(/rail-icon--figure/g)).toHaveLength(2);
    // `moduleNameMapper` collapses every asset import to one stub string, so
    // the two crops cannot be told apart by `src`. Their intrinsic sizes can,
    // and those ARE the thing worth pinning: each is a crop of its mascot's
    // pixel grid, so a regression to the whole figure changes them. Beacon's
    // lamp is 10x14 out of a 14x18 mascot; Grandbo's head is 33x28.
    expect(html).toContain('width="10" height="14"');
    expect(html).toContain('width="33" height="28"');
  });

  it('marks the active destination', () => {
    expect(render({ slug: 'acme', section: 'grandbo' })).toContain('rail-link--active');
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

  it('prefers an explicitly passed name over the resolved one', () => {
    expect(render({ slug: 'acme', orgName: 'Acme Corp' })).toContain('Acme Corp');
  });

  it('ignores a blank override and keeps the resolved name', () => {
    expect(render({ slug: 'acme', orgName: '   ' })).toContain('Northwind Traders');
  });
});

// Feature 20260904-091743: organization Settings is for owners and admins.
describe('AppRail settings scoping (feature 20260904-091743)', () => {
  it('hides the organization Settings entry from a member who is not an admin, keeps Your settings', () => {
    mockRole = { role: 'responder', isAdmin: false, isLoading: false, ready: true };
    const html = render();
    expect(html).not.toContain('>Settings</span>');
    expect(html).toContain('>Your settings</span>');
  });
  it('shows both entries to an admin', () => {
    mockRole = { role: 'admin', isAdmin: true, isLoading: false, ready: true };
    const html = render();
    expect(html).toContain('>Settings</span>');
    expect(html).toContain('>Your settings</span>');
  });
});
