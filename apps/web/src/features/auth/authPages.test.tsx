// authPages.test.tsx: specs/20261018-ui-overhaul T078 and T079 (FR-009, FR-010,
// FR-011, FR-031). The sign-in family stops printing sentences that repeat the
// title or the button, keeps the rules and consequences that must stay in view,
// and gives every dead end one action.
//
// No jsdom: each page is rendered to a string with its API client mocked (the
// real one reads `import.meta`). Effects do not run in a string render, so a
// page whose content comes from an effect is checked in the state it first
// renders in, and its other states from the source it is made of.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../../api', () => ({
  DOCS_BASE: 'https://docs.example.test',
  discoverIdp: jest.fn(),
  login: jest.fn(),
  register: jest.fn(),
  setSession: jest.fn(),
  getAccessToken: jest.fn(),
  confirmEmailVerification: jest.fn(),
  resendEmailVerification: jest.fn(),
  requestPasswordReset: jest.fn(),
  confirmPasswordReset: jest.fn(),
  acceptInvitation: jest.fn(),
  redeemIncidentShare: jest.fn(),
  createOrganization: jest.fn(),
}));
jest.mock('../../api/assistants', () => ({ postConsentDecision: jest.fn() }));
jest.mock('../../api/me', () => ({ getMe: jest.fn(), getMyOrganizations: jest.fn() }));
jest.mock('../../analytics/client', () => ({ track: jest.fn(), identify: jest.fn() }));
jest.mock('../../analytics/campaign', () => ({ getVisitCampaign: () => undefined }));
jest.mock('../../app/queryClient', () => ({ queryClient: { invalidateQueries: jest.fn() } }));
jest.mock('@landfall/org-ui', () => ({ ContactStep: () => null }));

import { getAccessToken } from '../../api';
import { LoginForm } from './LoginForm';
import { SsoContinue } from './SsoContinue';
import { RegisterForm } from './RegisterForm';
import { ResetPasswordForm } from './ResetPasswordForm';
import { ResetPasswordConfirmForm } from './ResetPasswordConfirmForm';
import { ResetPasswordPage } from '../../pages/ResetPasswordPage';
import { VerifyEmailPage } from '../../pages/VerifyEmailPage';
import { RedeemSharePage } from '../../pages/RedeemSharePage';
import { ConnectAssistantPage, SAFETY_DETAIL, SAFETY_LINE, SAFETY_LINE_WITH_ACK } from '../../pages/ConnectAssistantPage';
import { SelectOrganization } from '../../onboarding/SelectOrganization';
import { AcceptInvite } from '../../invitations/AcceptInvite';

const tokenMock = getAccessToken as jest.MockedFunction<typeof getAccessToken>;
const noop = (): void => undefined;
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const words = (html: string): number => text(html).split(' ').filter(Boolean).length;
const src = (rel: string): string => readFileSync(resolve(__dirname, rel), 'utf8');

type TestWindow = { location: { pathname: string; search: string; href: string } };
function setLocation(pathname: string, search = ''): void {
  (globalThis as unknown as { window: TestWindow }).window.location = { pathname, search, href: pathname + search };
}

beforeEach(() => {
  tokenMock.mockReturnValue(null);
  setLocation('/');
});

/** A signed-looking envelope: the consent page only decodes the middle part, for display. */
function envelope(env: { redirectUri: string; scopes: string[]; incidentNumber?: number }): string {
  const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64({ env })}.sig`;
}

describe('sign in', () => {
  const html = renderToStaticMarkup(<LoginForm onSignedIn={noop} onSwitchToRegister={noop} onForgotPassword={noop} />);

  it('has no dot placeholder, and puts "Forgot?" on the password label row', () => {
    expect(html).not.toContain('••');
    expect(html).toMatch(/<div class="label-row"><label for="login-password">Password<\/label><button type="button" class="link">Forgot\?<\/button><\/div>/);
    expect(html).not.toContain('Forgot your password?');
  });

  it('ends in one footer link, "Create account"', () => {
    expect(html).not.toContain('Don&#x27;t have an account');
    expect((html.match(/class="auth-footer"/g) ?? []).length).toBe(1);
    expect(html).toMatch(/<div class="auth-footer"><button type="button" class="link">Create account<\/button><\/div>/);
  });

  it('has exactly one error location, shared with a notice from the round trip before it', () => {
    expect((html.match(/class="error"/g) ?? []).length).toBe(0);
    const withNotice = renderToStaticMarkup(
      <LoginForm onSignedIn={noop} onSwitchToRegister={noop} onForgotPassword={noop} notice="That sign-in didn’t complete. Please try again." />,
    );
    expect((withNotice.match(/class="error"/g) ?? []).length).toBe(1);
    expect(withNotice).toContain('That sign-in didn’t complete. Please try again.');
    expect(withNotice).toContain('role="alert"');
  });

  it('SSO continue no longer repeats its title and button in a paragraph, and keeps the way back', () => {
    const sso = renderToStaticMarkup(<SsoContinue providerDisplayName="Okta" redirectUrl="https://idp.example.test" onUsePassword={noop} />);
    expect(sso).toContain('Continue with Okta');
    expect(sso).toContain('Continue to Okta');
    expect(sso).toContain('Use a password instead');
    expect(text(sso)).not.toContain('Your organization signs in through');
    expect(sso).not.toContain('<p>');
  });
});

describe('register', () => {
  const html = renderToStaticMarkup(<RegisterForm onRegistered={noop} onSwitchToLogin={noop} />);

  it('has no subtitle, and keeps the password rule visible as a hint, not a placeholder', () => {
    expect(text(html)).not.toContain("Next, you'll name your organization");
    expect(html).toContain('<p id="register-password-hint" class="field-hint">At least 12 characters.</p>');
    expect(html).not.toMatch(/placeholder="[^"]*characters/);
  });

  it('shows the privacy notice as a link in the footer next to Sign in, not as a sentence', () => {
    expect(text(html)).not.toContain('What we collect');
    expect(html).toContain('href="https://docs.example.test/privacy"');
    expect(html).toMatch(/<div class="auth-footer">.*>Sign in<.*>Privacy notice<\/a><\/div>/);
  });
});

describe('reset password', () => {
  it('the request form has no subtitle that restates its button', () => {
    const html = renderToStaticMarkup(<ResetPasswordForm onBackToLogin={noop} />);
    expect(text(html)).not.toContain('Enter your email');
    expect(html).toContain('Send reset link');
    expect(html).toContain('Back to sign in');
  });

  it('the confirm form shows the 12-character rule as a visible hint, not a placeholder', () => {
    const html = renderToStaticMarkup(<ResetPasswordConfirmForm token="t" onReset={noop} />);
    expect(html).toContain('id="new-password-hint" class="field-hint"');
    expect(text(html)).toContain('At least 12 characters.');
    expect(html).not.toMatch(/placeholder=/);
    expect(html).toContain('aria-describedby="new-password-hint"');
  });

  it('keeps the sent confirmation words, and a failed attempt keeps its error and offers one way forward', () => {
    const source = src('./ResetPasswordForm.tsx');
    expect(source).toContain('a reset link is on its way. Open it on this');
    expect(source).toContain('device.');
    const confirm = src('./ResetPasswordConfirmForm.tsx');
    expect(confirm).toContain("'Link expired or already used'");
    expect(confirm).toContain('Request a new link');
  });

  it('a link with no token says so and offers "Request a new link" instead of pointing at another page', () => {
    const html = renderToStaticMarkup(<ResetPasswordPage token={null} />);
    expect(html).toContain('This reset link is malformed.');
    expect(html).toMatch(/<button type="button" class="button">Request a new link<\/button>/);
    expect(text(html)).not.toContain('from the sign-in page');
  });
});

describe('verify email', () => {
  it('failed and signed out: the error and one action, Sign in', () => {
    const html = renderToStaticMarkup(<VerifyEmailPage token={null} />);
    expect(html).toContain('We could not confirm this address');
    expect(html).toContain('This confirmation link is malformed.');
    expect(html).toMatch(/<a class="button" href="\/">Sign in<\/a>/);
    expect(html).not.toContain('Back to Landfall');
    expect(html).not.toContain('Send me a new link');
    expect((html.match(/class="button"/g) ?? []).length).toBe(1);
  });

  it('failed and signed in: the error and one action, Send me a new link', () => {
    tokenMock.mockReturnValue('access-token');
    const html = renderToStaticMarkup(<VerifyEmailPage token={null} />);
    expect(html).toContain('Send me a new link');
    expect(html).not.toContain('>Sign in<');
    expect(html).not.toContain('Back to Landfall');
    expect(text(html)).not.toContain('Sign in, and you can ask for a new link from here');
    expect((html.match(/class="button"/g) ?? []).length).toBe(1);
  });

  it('confirmed: the title and Continue, with no line about the AI investigators; the resent line stays', () => {
    const source = src('../../pages/VerifyEmailPage.tsx');
    expect(source).toContain('Email address confirmed');
    expect(source).toMatch(/<a className="button" href=\{window\.location\.pathname\}>\s*Continue\s*<\/a>/);
    expect(source).not.toContain('AI investigators');
    expect(source).not.toContain('Back to Landfall');
    expect(source).toContain('We sent a new link. It replaces any earlier one, so use the newest email.');
  });
});

describe('choose an organization', () => {
  const html = renderToStaticMarkup(
    <SelectOrganization
      organizations={[
        { slug: 'zz-acme-slug', name: 'Acme', role: 'admin' } as never,
        { slug: 'zz-globex-slug', name: 'Globex', role: 'member' } as never,
      ]}
      onSelect={noop}
      onCreateNew={noop}
    />,
  );

  it('has no subtitle, shows the role as a small tag, and prints the address under the name', () => {
    expect(text(html)).not.toContain('Pick an organization to continue');
    expect(html).toContain('<span class="org-select-role">admin</span>');
    expect(html).toContain('<span class="org-select-role">member</span>');
    expect(html).not.toContain('org-select-meta');
    expect(text(html)).toContain('+ New organization');
  });

  it('prints the address as visible text, not only in a tooltip, so two organizations of one name differ', () => {
    expect(html).toContain('<span class="org-select-name">Acme</span><span class="org-select-slug">zz-acme-slug</span>');
    expect(html).toContain('<span class="org-select-name">Globex</span><span class="org-select-slug">zz-globex-slug</span>');
    expect(src('../../onboarding/SelectOrganization.tsx')).not.toContain('<Tooltip');
    const twins = renderToStaticMarkup(
      <SelectOrganization
        organizations={[
          { slug: 'acme', name: 'Acme', role: 'admin' } as never,
          { slug: 'acme-staging', name: 'Acme', role: 'member' } as never,
        ]}
        onSelect={noop}
        onCreateNew={noop}
      />,
    );
    expect(text(twins)).toContain('Acme acme admin');
    expect(text(twins)).toContain('Acme acme-staging member');
  });
});

describe('create organization', () => {
  it('has no subtitle, and keeps the address rule in plain words', () => {
    const source = src('../../onboarding/CreateOrg.tsx');
    expect(source).not.toContain('This is where your team');
    expect(source).toContain('Use 2 to 63 characters: lowercase letters, numbers and hyphens.');
  });
});

describe('accept an invitation', () => {
  it('drops the "Accepting your invitation." line while joining', () => {
    setLocation('/invitations/accept', '?token=abc');
    const html = renderToStaticMarkup(<AcceptInvite />);
    expect(html).toContain('Joining…');
    expect(text(html)).not.toContain('Accepting your invitation');
  });

  it('no longer has the "You\'re in!" card: after the password and contact steps it redirects', () => {
    const source = src('../../invitations/AcceptInvite.tsx');
    expect(source).not.toContain("You&apos;re in!");
    expect(source).not.toContain('Welcome aboard');
    expect(source).toContain('window.location.replace(landing)');
    // the contact step: the on-call line stays visible, the settings line is an InfoTip
    expect(source).toContain('Only used if you are put on call.');
    expect(source).toContain('<InfoTip label="About these details">Edit later in Your settings.</InfoTip>');
    expect(source).toContain('collapseOrder');
  });
});

describe('join from a share link', () => {
  // a ticket whose middle part names the account it was made for
  const ticket = `h.${Buffer.from(JSON.stringify({ email: 'dana@acme.test' })).toString('base64url')}.s`;
  const render = (): string => {
    setLocation('/o/acme/incidents/inc-1/share/redeem', `?ticket=${ticket}`);
    return renderToStaticMarkup(<RedeemSharePage slug="acme" incident="inc-1" />);
  };

  it('is one card: Continue as, an "or" divider, then the name and Join as guest', () => {
    const html = render();
    expect((html.match(/class="card"/g) ?? []).length).toBe(1);
    expect(html).toContain('Continue as dana@acme.test');
    expect(html).toContain('class="auth-or"');
    expect(html.indexOf('Continue as')).toBeLessThan(html.indexOf('class="auth-or"'));
    expect(html.indexOf('class="auth-or"')).toBeLessThan(html.indexOf('Your name'));
    expect(html.indexOf('Your name')).toBeLessThan(html.indexOf('Join as guest'));
    // the guest button is the second choice while the member path is offered
    expect(html).toMatch(/<button type="submit" class="button-secondary"[^>]*disabled=""[^>]*>Join as guest<\/button>/);
  });

  it('removes the lede and the account sentence; the tip and the guest scope stay', () => {
    const html = render();
    expect(text(html)).not.toContain("You've been invited into a live incident war room");
    expect(text(html)).not.toContain('single-use');
    expect(text(html)).not.toContain("That's the account this link was created for");
    expect(html).toContain('aria-label="About continuing with this account"');
    expect(html).not.toContain('Signs you in; no password needed.'); // closed tip
    expect(text(html)).toContain('Guest access covers this incident only.');
    expect(src('../../pages/RedeemSharePage.tsx')).toContain('Signs you in; no password needed.');
    expect(src('../../pages/RedeemSharePage.tsx')).toContain('This link has expired or was already used. Ask for a fresh one.');
  });

  it('a link with no code says what happened and what to do, with one way back to Landfall', () => {
    tokenMock.mockReturnValue(null);
    setLocation('/o/acme/incidents/inc-1/share/redeem', '');
    const html = renderToStaticMarkup(<RedeemSharePage slug="acme" incident="inc-1" />);
    expect(html).toContain('This link is incomplete');
    expect(text(html)).toContain('This link is missing its code. Ask the person who shared it for a new link.');
    expect(html).toMatch(/<a class="button" href="\/">Back to Landfall<\/a>/);
    // The one action: no form, no button, no guest field on a link that cannot be redeemed.
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('Join as guest');
    expect(text(html)).not.toContain('ticket');
  });

  it('without a member path it is the guest form alone, no divider', () => {
    setLocation('/o/acme/incidents/inc-1/share/redeem', '?ticket=opaque');
    const html = renderToStaticMarkup(<RedeemSharePage slug="acme" incident="inc-1" />);
    expect(html).not.toContain('auth-or');
    expect(html).not.toContain('Continue as');
    expect(html).toContain('Join as guest');
    expect(html).not.toContain('button-secondary');
  });
});

describe('connect an assistant (consent)', () => {
  const req = envelope({ redirectUri: 'https://claude.example.test/callback', scopes: ['mcp:read', 'mcp:ack'] });
  const render = (r = req): string => {
    tokenMock.mockReturnValue('access-token');
    return renderToStaticMarkup(<ConnectAssistantPage req={r} slug="acme" />);
  };

  it('is one card with no card inside it, 480px wide', () => {
    const html = render();
    expect((html.match(/class="card/g) ?? []).length).toBe(1);
    expect(html).toContain('class="card card--wide"');
  });

  it('shows the three fact rows, the host in the warning row, and Unverified app.', () => {
    const html = render();
    expect(html).toContain('Unverified app.');
    expect(html).toMatch(/<div class="consent-fact consent-fact--warn"><dt>Delivers to<\/dt><dd>claude\.example\.test<\/dd><\/div>/);
    expect(text(html)).toContain('Covers Every incident in acme');
    expect(text(html)).toMatch(/Can Read incidents/);
    const one = render(envelope({ redirectUri: 'https://x.example.test/cb', scopes: ['mcp:read'], incidentNumber: 42 }));
    expect(text(one)).toContain('One incident only (acme 42)');
  });

  it('keeps the acknowledgement off by default, behind an InfoTip, and the safety line visible with its full list in a tip', () => {
    const html = render();
    expect(html).toMatch(/<input type="checkbox"\/>/);
    expect(html).not.toContain('checked');
    expect(html).toContain('aria-label="What recording that you have seen an incident does"');
    expect(text(html)).toContain(SAFETY_LINE);
    expect(html).toContain('aria-label="What this connection can never do"');
    expect(html).not.toContain(SAFETY_DETAIL);
    expect(SAFETY_LINE).toBe('Read-only. It cannot run, approve, page or message anyone.');
    // once the one writing capability is ticked the line stops claiming read-only outright
    expect(SAFETY_LINE_WITH_ACK).toContain('apart from the acknowledgement');
    expect(src('../../pages/ConnectAssistantPage.tsx')).toContain("grantAck && offersAck ? SAFETY_LINE_WITH_ACK : SAFETY_LINE");
  });

  it('puts Approve and Decline last, in the bar fixed to the bottom of the card', () => {
    const html = render();
    const bar = html.indexOf('class="consent-actions"');
    expect(bar).toBeGreaterThan(html.indexOf('consent-safety'));
    expect(html.slice(bar)).toMatch(/Approve.*Decline/);
    expect(html.slice(bar)).not.toContain('consent-safety');
  });

  it('puts little in front of Approve: at most 100 words of copy', () => {
    const html = render();
    const beforeApprove = html.slice(0, html.indexOf('class="consent-actions"'));
    expect(words(beforeApprove)).toBeLessThanOrEqual(100);
    expect(text(html)).not.toContain('This connection can never approve a fix');
  });

  it.each([
    ['no request at all', null],
    ['a request that is not a signed envelope', 'garbage'],
  ])('%s: says what to do and offers one way back to Landfall, signed in or not', (_name, bad) => {
    for (const token of [null, 'access-token']) {
      tokenMock.mockReturnValue(token);
      const html = renderToStaticMarkup(<ConnectAssistantPage req={bad} slug="acme" />);
      expect(html).toContain('That connection request is not valid');
      expect(text(html)).toContain('Go back to your assistant and connect again.');
      expect(html).toMatch(/<a class="button" href="\/">Back to Landfall<\/a>/);
      expect(html).not.toContain('<button');
      expect(html).not.toContain('Approve');
      expect(html).not.toContain('Decline');
    }
  });

  it('keeps Sign in as the one action for a signed-out visitor, with no subtitle', () => {
    tokenMock.mockReturnValue(null);
    const html = renderToStaticMarkup(<ConnectAssistantPage req={req} slug="acme" />);
    expect(html).toContain('Sign in to connect your assistant');
    expect(text(html)).not.toContain('the way you normally do');
    expect((html.match(/<button/g) ?? []).length).toBe(1);
  });
});

describe('no em dash in anything newly written for these pages', () => {
  it.each([
    ['LoginForm.tsx', './LoginForm.tsx'],
    ['ResetPasswordConfirmForm.tsx', './ResetPasswordConfirmForm.tsx'],
    ['VerifyEmailPage.tsx', '../../pages/VerifyEmailPage.tsx'],
    ['SelectOrganization.tsx', '../../onboarding/SelectOrganization.tsx'],
    ['RedeemSharePage.tsx', '../../pages/RedeemSharePage.tsx'],
  ])('%s prints none', (_name, rel) => {
    // JSX text and string literals only: a comment may use one.
    const code = src(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toContain('—');
  });
});
