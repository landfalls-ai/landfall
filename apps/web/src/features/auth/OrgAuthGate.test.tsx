// OrgAuthGate.test.tsx — feature 045, SC-001 / SC-004 / FR-004 / FR-006.
//
// The property under test is a NEGATIVE one, which is why it is worth a test at
// all: for every branch the resolver did NOT offer, the corresponding
// credential field must not be in the rendered output. Reading the component
// and agreeing that it looks right is exactly how that regresses — someone adds
// a helpful "or use your password instead" link to the redirect screen, and an
// internal organization quietly starts authenticating by password again, which
// is the defect this whole feature exists to close.
//
// The API module is mocked wholesale: the web unit suite runs under a node jest
// environment and the real client uses `import.meta`.

jest.mock('../../api', () => ({
  getOrgAuthMethods: jest.fn(),
  discoverIdp: jest.fn(),
  login: jest.fn(),
  setAccessToken: jest.fn(),
}));

import { renderToStaticMarkup } from 'react-dom/server';
import { OrgAuthScreen, type OrgAuthState } from './OrgAuthGate';

const noop = (): void => undefined;

function render(state: OrgAuthState): string {
  return renderToStaticMarkup(
    <OrgAuthScreen
      slug="acme"
      state={state}
      onChangeOrganization={noop}
      onSignedIn={noop}
      onForgotPassword={noop}
      onSwitchToRegister={noop}
    />,
  );
}

/** The only thing that counts as "a password field is rendered". */
function hasPasswordInput(html: string): boolean {
  return /type="password"/.test(html);
}

describe('OrgAuthGate — renders exactly the offered branch (SC-001, FR-004)', () => {
  it('password branch: renders the password form', () => {
    const html = render({ status: 'ready', methods: [{ kind: 'password' }] });
    expect(hasPasswordInput(html)).toBe(true);
  });

  it('SSO-ONLY branch: renders a redirect and NO password field', () => {
    const html = render({
      status: 'ready',
      methods: [{ kind: 'sso', startUrl: 'https://api.test/o/acme/auth/sso/start' }],
    });
    expect(hasPasswordInput(html)).toBe(false);
    expect(html).toContain('Continue');
  });

  it('KEYCLOAK branch: renders a redirect and NO password field', () => {
    const html = render({
      status: 'ready',
      methods: [{ kind: 'keycloak', startUrl: 'https://api.test/o/landfall/auth/keycloak/start' }],
    });
    expect(hasPasswordInput(html)).toBe(false);
  });

  it('sso + password: both are offered, because the resolver offered both', () => {
    const html = render({
      status: 'ready',
      methods: [
        { kind: 'sso', startUrl: 'https://api.test/o/acme/auth/sso/start' },
        { kind: 'password' },
      ],
    });
    expect(hasPasswordInput(html)).toBe(true);
    expect(html).toContain('single sign-on');
  });
});

describe('OrgAuthGate — the fail-closed state (SC-004, FR-003, FR-006)', () => {
  const html = (): string => render({ status: 'ready', methods: [] });

  it('says sign-in is unavailable and points at support', () => {
    expect(html()).toContain('Sign-in unavailable');
    expect(html()).toMatch(/contact support/i);
  });

  it('offers NO password affordance — not even a disabled one', () => {
    expect(hasPasswordInput(html())).toBe(false);
  });

  it('offers NO recovery link — FR-006 resolved break-glass to operator-assisted', () => {
    // A "forgot your password" link here would invite people to believe the
    // problem is their memory. There is deliberately no self-service path.
    expect(html()).not.toMatch(/forgot/i);
    expect(html()).not.toMatch(/reset/i);
  });

  it('is never a dead end — the way back to the picker is present', () => {
    expect(html()).toMatch(/different organization/i);
  });
});

describe('OrgAuthGate — a lookup failure is not the fail-closed state', () => {
  it('renders no credential field when the branch could not be determined', () => {
    // Nothing is known about this organization's posture, so offering any
    // credential field would be inventing an answer.
    const html = render({ status: 'error' });
    expect(hasPasswordInput(html)).toBe(false);
    // The apostrophe is HTML-escaped in the static render.
    expect(html).toMatch(/reach the sign-in service/i);
  });

  it('renders no credential field while still loading', () => {
    expect(hasPasswordInput(render({ status: 'loading' }))).toBe(false);
  });
});
