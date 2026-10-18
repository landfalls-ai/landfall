// SecurityPanel.test.tsx: Sign-in and SSO (specs/20261018-ui-overhaul, FR-004,
// FR-009, task T062). Server-rendered, with the query cache seeded where a panel
// reads through TanStack Query and the panels' own `initial*` props where they read
// with a plain effect: no network, no jsdom.
// What it pins: the identity provider's three steps and that only the NEXT one is
// primary; the provider's actions in one menu; Email domains, SCIM and Advanced
// collapsed until there is something in them; Guest access as a row with its live
// status; and the text that must stay visible (the redirect URI as copyable code,
// "Stored in the secret manager. Never shown again.", the break-glass line, the DNS TXT
// steps, the SCIM token dialog).
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { DomainClaimView, TenantIdpView } from '../../api';
import { GuestJoinConfig, guestJoinStatus } from '../../admin/GuestJoinConfig';
import { LEGACY_SECRET_HINT, SsoConfig } from '../../admin/SsoConfig';
import { DomainClaims, domainsMeta } from './DomainClaims';
import { IdentityProviderSettings, SECRET_HINT } from './IdentityProviderSettings';
import { SCIM_NOT_TURNED_ON, ScimSettings, scimMeta } from './ScimSettings';
import { BREAK_GLASS_LINE, SecurityPanel } from './SecurityPanel';
import { connectIsNext, idpStatusBadge, idpSteps } from './idpSteps';

const SLUG = 'acme';
const DASHES = /[–—]/;

function render(node: React.ReactElement, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })): string {
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const provider = (over: Partial<TenantIdpView> = {}): TenantIdpView => ({
  id: 'p1',
  displayName: 'Okta',
  issuer: 'https://acme.okta.com',
  clientId: '0oa1example',
  scopes: ['openid'],
  status: 'verified',
  lastVerifiedAt: '2026-10-17T10:00:00.000Z',
  testedAt: null,
  testedBy: null,
  endpoints: { authorization: 'a', token: 't', jwks: 'j', userinfo: null },
  ...over,
});

const primaries = (html: string): number => (html.match(/ds-btn--primary/g) ?? []).length;

describe('idpSteps', () => {
  const states = (p: Parameters<typeof idpSteps>[0]): string => idpSteps(p).map((s) => `${s.label}:${s.state}`).join(' ');

  it('starts at Connect with no provider', () => {
    expect(states(null)).toBe('Connect:next Test:todo Activate:todo');
  });

  it('keeps Connect next while a provider is only saved', () => {
    expect(states({ status: 'draft', testedAt: null })).toBe('Connect:next Test:todo Activate:todo');
  });

  it('moves to Test once validated, then to Activate once tested', () => {
    expect(states({ status: 'verified', testedAt: null })).toBe('Connect:done Test:next Activate:todo');
    expect(states({ status: 'verified', testedAt: '2026-10-17T11:00:00.000Z' })).toBe('Connect:done Test:done Activate:next');
  });

  it('has nothing next once active', () => {
    expect(states({ status: 'active', testedAt: '2026-10-17T11:00:00.000Z' })).toBe('Connect:done Test:done Activate:done');
  });

  it('sends a disabled provider back to Connect, the only way to a fresh validation', () => {
    expect(states({ status: 'disabled', testedAt: '2026-10-17T11:00:00.000Z' })).toBe('Connect:next Test:todo Activate:todo');
  });

  it('has at most one next step in any state', () => {
    for (const status of ['draft', 'verified', 'active', 'disabled'] as const) {
      for (const testedAt of [null, '2026-10-17T11:00:00.000Z']) {
        expect(idpSteps({ status, testedAt }).filter((s) => s.state === 'next').length).toBeLessThanOrEqual(1);
      }
    }
  });

  it('shows the connection form open exactly when Connect is next', () => {
    expect(connectIsNext(null)).toBe(true);
    expect(connectIsNext({ status: 'draft', testedAt: null })).toBe(true);
    expect(connectIsNext({ status: 'disabled', testedAt: null })).toBe(true);
    expect(connectIsNext({ status: 'verified', testedAt: null })).toBe(false);
    expect(connectIsNext({ status: 'active', testedAt: null })).toBe(false);
  });

  it('names each status for the badge', () => {
    expect(idpStatusBadge('active')).toEqual({ label: 'Active', tone: 'success' });
    expect(idpStatusBadge('verified').label).toBe('Validated');
    expect(idpStatusBadge('disabled').tone).toBe('warning');
    expect(idpStatusBadge('draft').label).toBe('Not validated');
  });
});

describe('IdentityProviderSettings', () => {
  it('with no provider shows the three steps, the redirect URI to copy and the connection form', () => {
    const html = render(<IdentityProviderSettings slug={SLUG} initialProvider={null} />);
    for (const step of ['Connect', 'Test', 'Activate']) expect(html).toContain(`<span>${step}</span>`);
    expect(html).toContain('http://org-ui.test/o/acme/auth/sso/callback');
    expect(html).toContain('aria-label="Copy redirect URI"');
    for (const label of ['Provider name', 'Issuer URL', 'Client ID', 'Client secret']) expect(html).toContain(label);
    expect(html).toContain(SECRET_HINT);
    expect(html).toContain('>Validate and save<');
    expect(primaries(html)).toBe(1);
  });

  it('keeps the secret line exactly as the review asked, and shows no actions menu before there is a provider', () => {
    expect(SECRET_HINT).toBe('Stored in the secret manager. Never shown again.');
    expect(render(<IdentityProviderSettings slug={SLUG} initialProvider={null} />)).not.toContain('Provider actions');
  });

  it('marks the next step and puts the one primary on Run a test sign-in when validated but untested', () => {
    const html = render(<IdentityProviderSettings slug={SLUG} initialProvider={provider()} />);
    expect(html).toMatch(/<li class="st-step st-step--next" aria-current="step" data-step="test">/);
    expect(html).toMatch(/<li class="st-step st-step--done" data-step="connect">/);
    expect(html).toContain('>Run a test sign-in<');
    expect(html).not.toContain('Activate for everyone');
    expect(primaries(html)).toBe(1);
    expect(html).toContain('Not yet completed');
  });

  it('moves the one primary to Activate for everyone once the administrator has tested', () => {
    const html = render(
      <IdentityProviderSettings slug={SLUG} initialProvider={provider({ testedAt: '2026-10-17T11:00:00.000Z', testedBy: 'Ada Example' })} />,
    );
    expect(html).toContain('>Activate for everyone<');
    expect(html).not.toContain('Run a test sign-in');
    expect(html).toContain('Completed by Ada Example');
    expect(primaries(html)).toBe(1);
  });

  it('has no primary button when the provider is active, and keeps the connection form behind Replace', () => {
    const html = render(
      <IdentityProviderSettings slug={SLUG} initialProvider={provider({ status: 'active', testedAt: '2026-10-17T11:00:00.000Z', testedBy: 'Ada Example' })} />,
    );
    expect(primaries(html)).toBe(0);
    expect(html).toContain('Replace the configuration');
    expect(html).toContain('Active. Your team signs in through this provider.');
  });

  it('puts every provider action in one menu', () => {
    const html = render(<IdentityProviderSettings slug={SLUG} initialProvider={provider()} />);
    expect((html.match(/aria-label="Provider actions"/g) ?? []).length).toBe(1);
    for (const gone of ['>Re-validate<', '>Rotate secret<', '>Disable<', '>Remove<']) expect(html).not.toContain(gone);
  });

  it('is not an h1 and carries no em dash', () => {
    const html = render(<IdentityProviderSettings slug={SLUG} initialProvider={provider()} />);
    expect(html).not.toMatch(/<h1[ >]/);
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(DASHES);
  });

  it('drops the intro paragraphs into an info button', () => {
    const html = render(<IdentityProviderSettings slug={SLUG} initialProvider={null} />);
    expect(html).toContain('aria-label="About single sign-on"');
    expect(html).not.toContain('Connect your organization');
    expect(html).not.toContain('Register Landfall as an application');
  });
});

describe('DomainClaims', () => {
  const claims: DomainClaimView[] = [
    { domain: 'acme.example.com', status: 'verified', recordName: '_landfall.acme.example.com', recordType: 'TXT', recordValue: 'landfall-verify=abc', verifiedAt: '2026-10-17T12:00:00.000Z', lastCheckedAt: null },
    { domain: 'staging.example.com', status: 'pending', recordName: '_landfall.staging.example.com', recordType: 'TXT', recordValue: 'landfall-verify=def', verifiedAt: null, lastCheckedAt: null },
  ];

  it('is closed with nothing in it, and says None', () => {
    const html = render(<DomainClaims slug={SLUG} initialClaims={[]} />);
    expect(html).toContain('<details class="st-disclosure" data-testid="domains-panel">');
    expect(html).toContain('>None<');
    expect(html).toContain('aria-label="About email domains"');
  });

  it('is open once a domain has been claimed', () => {
    expect(render(<DomainClaims slug={SLUG} initialClaims={claims} />)).toMatch(/<details class="st-disclosure" open=""/);
  });

  it('shows the DNS TXT steps for a domain that is not verified yet, and only for it', () => {
    const html = render(<DomainClaims slug={SLUG} initialClaims={claims} />);
    expect(html).toContain('_landfall.staging.example.com');
    expect(html).toContain('landfall-verify=def');
    expect(html).toContain('DNS changes can take a few minutes to propagate.');
    expect(html).not.toContain('landfall-verify=abc');
    expect(html).toContain('>Verify now<');
    expect(html).toContain('>Re-check<');
  });

  it('puts removal in each row menu', () => {
    const html = render(<DomainClaims slug={SLUG} initialClaims={claims} />);
    expect(html).toContain('aria-label="Actions for acme.example.com"');
  });

  it('summarises the claims in a word or two', () => {
    expect(domainsMeta([])).toBe('None');
    expect(domainsMeta([claims[0]])).toBe('1 verified');
    expect(domainsMeta(claims)).toBe('2 domains');
  });

  it('has no primary: Claim this domain is an outline button, so the view\'s one primary stays the identity provider\'s next step', () => {
    const html = render(<DomainClaims slug={SLUG} initialClaims={claims} />);
    expect(primaries(html)).toBe(0);
    expect(html).toMatch(/ds-btn--outline[^>]*>Claim this domain</);
  });

  it('says it could not load, opens, and offers Retry when the read failed: never "None"', () => {
    const html = render(<DomainClaims slug={SLUG} initialLoadError="Landfall is briefly unavailable." />);
    expect(domainsMeta([], true)).toBe('Could not load');
    expect(html).toContain('>Could not load<');
    expect(html).not.toContain('>None<');
    expect(html).toMatch(/<details class="st-disclosure" open=""/);
    expect(html).toContain('data-testid="domains-load-failed"');
    expect(html).toContain('Landfall is briefly unavailable.');
    expect(html).toContain('>Retry<');
  });
});

describe('ScimSettings', () => {
  const mappings = [{ groupName: 'platform-admins', roleKey: 'admin', updatedAt: '2026-10-17T12:00:00.000Z', updatedBy: 'Ada Example' }];

  it('says it is not turned on, and who turns it on, when the organization does not carry SCIM', () => {
    const html = render(<ScimSettings slug={SLUG} initialState={{ entitled: false, enabled: false, baseUrl: null, mappings: null }} />);
    expect(html).toContain('data-testid="scim-entitlement-unavailable"');
    expect(html).toContain(SCIM_NOT_TURNED_ON.replace(/'/g, '&#x27;'));
    expect(html).toContain('>Not turned on<');
    expect(html).toMatch(/<details class="st-disclosure" data-testid="scim-panel">/);
  });

  it('offers Enable SCIM as an outline button, not a primary, when it is available and off', () => {
    const html = render(<ScimSettings slug={SLUG} initialState={{ entitled: true, enabled: false, baseUrl: null, mappings: null }} />);
    expect(html).toContain('>Enable SCIM<');
    expect(primaries(html)).toBe(0);
    expect(html).toMatch(/ds-btn--outline[^>]*>Enable SCIM</);
    expect(html).toContain('>Off<');
  });

  it('is open with the base URL to copy, the actions in a menu and the mappings as a table when on', () => {
    const html = render(<ScimSettings slug={SLUG} initialState={{ entitled: true, enabled: true, baseUrl: 'https://api.example.com/scim/v2/acme', mappings }} />);
    expect(html).toMatch(/<details class="st-disclosure" open=""/);
    expect(html).toContain('https://api.example.com/scim/v2/acme');
    expect(html).toContain('aria-label="Copy SCIM base URL"');
    expect(html).toContain('aria-label="SCIM actions"');
    expect(html).toContain('aria-label="Group to role mappings"');
    expect(html).toContain('platform-admins');
    expect(html).not.toContain('>Rotate token<');
    expect(html).not.toContain('>Disable SCIM<');
  });

  it('shows an empty line for no mappings', () => {
    const html = render(<ScimSettings slug={SLUG} initialState={{ entitled: true, enabled: true, baseUrl: 'https://api.example.com/scim/v2/acme', mappings: [] }} />);
    expect(html).toContain('No mappings yet');
  });

  it('summarises its state in a word', () => {
    expect(scimMeta(true, false, false)).toBe('');
    expect(scimMeta(false, false, false)).toBe('Not turned on');
    expect(scimMeta(false, true, false)).toBe('Off');
    expect(scimMeta(false, true, true)).toBe('On');
  });

  it('a failed read is "Could not load", not "Not turned on", whatever else is known', () => {
    expect(scimMeta(false, false, false, true)).toBe('Could not load');
    expect(scimMeta(false, true, true, true)).toBe('Could not load');
    // Still blank while loading.
    expect(scimMeta(true, false, false, true)).toBe('');
  });

  it('says it could not load, opens, and offers Retry, with no not-turned-on notice, when the read failed', () => {
    const html = render(
      <ScimSettings slug={SLUG} initialState={{ entitled: false, enabled: false, baseUrl: null, mappings: null, loadError: 'Could not load the SCIM settings.' }} />,
    );
    expect(html).toContain('>Could not load<');
    expect(html).not.toContain('>Not turned on<');
    expect(html).not.toContain('data-testid="scim-entitlement-unavailable"');
    expect(html).not.toContain(SCIM_NOT_TURNED_ON.replace(/'/g, '&#x27;'));
    expect(html).toMatch(/<details class="st-disclosure" open=""/);
    expect(html).toContain('data-testid="scim-load-failed"');
    expect(html).toContain('Could not load the SCIM settings.');
    expect(html).toContain('>Retry<');
    expect(html).not.toContain('>Enable SCIM<');
  });
});

describe('GuestJoinConfig', () => {
  it('is one switch with its live status line and no heading of its own', () => {
    const html = render(<GuestJoinConfig slug={SLUG} initialEnabled />);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('Guest access');
    expect(html).toContain('aria-label="About guest access"');
    expect(html).toContain('On. People without an account can join by share link.');
    expect(html).not.toMatch(/<h[12]/);
  });

  it('says Off when it is off', () => {
    const html = render(<GuestJoinConfig slug={SLUG} initialEnabled={false} />);
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('Off. Only signed-in members can join.');
  });

  it('words the status without dashes', () => {
    expect(guestJoinStatus(true)).not.toMatch(DASHES);
    expect(guestJoinStatus(false)).not.toMatch(DASHES);
  });

  it('drops the paragraph that repeated the status', () => {
    expect(render(<GuestJoinConfig slug={SLUG} initialEnabled />)).not.toContain('When on, people without a Landfall account');
  });
});

describe('SsoConfig (legacy)', () => {
  it('is a section of Advanced, not a card with an h1, and keeps its secret line short', () => {
    const html = render(<SsoConfig slug={SLUG} initialConfig={{ ssoEnabled: false }} />);
    expect(html).toContain('Enterprise SSO (legacy)');
    expect(html).not.toMatch(/<h1[ >]/);
    expect(html).not.toContain('Leave nothing else assumed');
    expect(html).not.toContain('This configures enterprise OIDC brokering');
    expect(html).toContain(LEGACY_SECRET_HINT);
    expect(html).toContain('SSO not configured');
    expect(html).toContain('>Enable SSO<');
  });

  it('says enabled and offers Update SSO when it is in use', () => {
    const html = render(<SsoConfig slug={SLUG} initialConfig={{ ssoEnabled: true, issuer: 'https://idp.example.com', clientId: 'legacy' }} />);
    expect(html).toContain('SSO enabled');
    expect(html).toContain('>Update SSO<');
    expect(html).toContain('value="https://idp.example.com"');
  });
});

describe('SecurityPanel', () => {
  function panel(federation: boolean | undefined): string {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    if (federation !== undefined) client.setQueryData(['org-auth-methods', SLUG], { federationAvailable: federation, methods: [] });
    return render(<SecurityPanel slug={SLUG} />, client);
  }

  it('keeps the break-glass line visible', () => {
    expect(BREAK_GLASS_LINE).toBe('The organization owner always keeps a password sign-in, even when SSO is required.');
    expect(panel(true)).toContain(BREAK_GLASS_LINE);
    expect(panel(false)).toContain(BREAK_GLASS_LINE);
  });

  it('shows the provider and the domains when federation is available, in that order', () => {
    const html = panel(true);
    expect(html.indexOf('data-testid="idp-panel"')).toBeGreaterThan(-1);
    expect(html.indexOf('data-testid="idp-panel"')).toBeLessThan(html.indexOf('data-testid="domains-panel"'));
    expect(html.indexOf('data-testid="domains-panel"')).toBeLessThan(html.indexOf('data-testid="scim-panel"'));
    expect(html.indexOf('data-testid="scim-panel"')).toBeLessThan(html.indexOf('data-testid="guest-access"'));
    expect(html.indexOf('data-testid="guest-access"')).toBeLessThan(html.indexOf('data-testid="advanced-panel"'));
  });

  it('says in one line that federation is not enabled, and still shows SCIM, guest access and Advanced', () => {
    const html = panel(false);
    expect(html).toContain('data-testid="federation-unavailable"');
    expect(html).not.toContain('data-testid="idp-panel"');
    expect(html).not.toContain('data-testid="domains-panel"');
    expect(html).toContain('data-testid="scim-panel"');
    expect(html).toContain('data-testid="guest-access"');
    expect(html).toContain('data-testid="advanced-panel"');
  });

  it('closes Advanced until the legacy method is in use', () => {
    expect(panel(true)).toContain('<details class="st-disclosure" data-testid="advanced-panel">');
  });

  it('drops the line that pointed at Your settings, and has no heading of level one', () => {
    const html = panel(true);
    expect(html).not.toContain('Your own connected assistants and API keys live under');
    expect(html).not.toContain('Break-glass access');
    expect(html).not.toMatch(/<h1[ >]/);
  });
});
