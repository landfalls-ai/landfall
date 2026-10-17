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
  it('orders them Home, Incidents, Integrations, Company second brain, Architecture, Settings, Your settings', () => {
    mockRole = { role: 'owner', isAdmin: true, isLoading: false, ready: true };
    const html = render();
    const order = ['Home', 'Incidents', 'Integrations', 'Company second brain', 'Architecture', 'Settings', 'Your settings'].map((label) =>
      html.indexOf(`>${label}</span>`),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('draws every destination as a stroked icon: no Unicode glyph and no character sprite', () => {
    const html = render();
    // Home, Incidents, On-call, Integrations, Company second brain, Architecture, Settings, Your settings.
    expect(html.match(/class="rail-icon"/g)).toHaveLength(8);
    expect(html).toContain('stroke="currentColor"');
    expect(html).not.toContain('rail-icon--figure');
    expect(html).not.toContain('<img');
    for (const glyph of ['⌂', '⚠', '⇄', '⚙', '◈']) {
      expect(html).not.toContain(glyph);
    }
  });

  it('names the memory destination Company second brain, with a short name for the collapsed rail', () => {
    const html = render();
    expect(html).toContain('aria-label="Company second brain"');
    expect(html).toContain('>Second brain</span>');
    expect(html).not.toContain('Grandbo');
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
