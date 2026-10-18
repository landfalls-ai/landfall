// SecurityPanel.mount.test.tsx: the parts of Sign-in and SSO that need state, mounted onto
// the minimal host in `testing/hostNode` (no jsdom), specs/20261018-ui-overhaul (T062).
// SecurityPanel.test.tsx covers what each block shows; these cover what happens while a
// request runs and after a test sign-in: a row menu that cannot start the same request twice
// (rotate, re-validate, remove), and a provider that is read again when the person comes back
// from the test, so Activate appears without a reload. The API is mocked; so is the dialog,
// since a Radix dialog needs a real DOM (its own render is tested in yourSettings.test.tsx).
import React, { act } from 'react';

jest.mock('@landfall/warroom-ui', () => {
  const actual = jest.requireActual<typeof import('@landfall/warroom-ui')>('@landfall/warroom-ui');
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    Modal: (p: { title?: string; children?: React.ReactNode }) => R.createElement('div', { 'data-testid': 'modal', 'data-title': p.title }, p.children),
  };
});
jest.mock('../../api', () => ({
  ...jest.requireActual<typeof import('../../api')>('../../api'),
  activateProvider: jest.fn(),
  deleteProvider: jest.fn(),
  disableProvider: jest.fn(),
  getGuestJoin: jest.fn(),
  getIdentityProvider: jest.fn(),
  revalidateProvider: jest.fn(),
  rotateProviderSecret: jest.fn(),
  setIdentityProvider: jest.fn(),
  startProviderTest: jest.fn(),
  claimDomain: jest.fn(),
  listDomainClaims: jest.fn(),
  revokeDomain: jest.fn(),
  verifyDomain: jest.fn(),
}));
jest.mock('../../api/organizations', () => ({
  ...jest.requireActual<typeof import('../../api/organizations')>('../../api/organizations'),
  getOrganization: jest.fn(),
}));
jest.mock('../../api/billing', () => ({
  ...jest.requireActual<typeof import('../../api/billing')>('../../api/billing'),
  getSubscription: jest.fn(),
}));
jest.mock('../../api/scim', () => ({
  disableScim: jest.fn(),
  enableScim: jest.fn(),
  listGroupMappings: jest.fn(),
  removeGroupMapping: jest.fn(),
  setGroupMapping: jest.fn(),
}));

import * as api from '../../api';
import * as scim from '../../api/scim';
import { getOrganization } from '../../api/organizations';
import { getSubscription } from '../../api/billing';
import type { DomainClaimView, TenantIdpView } from '../../api';
import { orgHost } from '../../host';
import { buttonByText, byTag, byTestId, click, installHostGlobals, mountOn, settle, unmount, type HostNode, type Mounted } from '../../testing/hostNode';
import { GuestJoinConfig } from '../../admin/GuestJoinConfig';
import { DomainClaims, domainMenuItems } from './DomainClaims';
import { IdentityProviderSettings, testReadOutcome } from './IdentityProviderSettings';
import { ScimSettings, scimMenuItems } from './ScimSettings';

const mocked = <T extends (...a: never[]) => unknown>(f: T): jest.MockedFunction<T> => f as unknown as jest.MockedFunction<T>;

const TESTED_AT = '2026-10-17T11:00:00.000Z';
const VERIFIED: TenantIdpView = {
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
};
const TESTED: TenantIdpView = { ...VERIFIED, testedAt: TESTED_AT, testedBy: 'Ada Example' };

// ---- window and document listeners, captured so a test can fire them ----------------------------
type Handler = () => void;
let listeners: Record<string, Handler[]> = {};
const on = (scope: 'window' | 'document', type: string): Handler[] => (listeners[`${scope}:${type}`] ??= []);
const fire = async (scope: 'window' | 'document', type: string): Promise<void> => {
  await act(async () => {
    for (const fn of [...on(scope, type)]) fn();
  });
  await settle();
};

beforeAll(() => {
  installHostGlobals();
  const g = globalThis as unknown as { window: Record<string, unknown>; document: Record<string, unknown> };
  const track = (scope: 'window' | 'document', target: Record<string, unknown>): void => {
    target.addEventListener = (type: string, fn: Handler) => void on(scope, type).push(fn);
    target.removeEventListener = (type: string, fn: Handler) => {
      listeners[`${scope}:${type}`] = on(scope, type).filter((f) => f !== fn);
    };
  };
  track('window', g.window);
  track('document', g.document);
  g.document.visibilityState = 'visible';
});

let mounted: Mounted | null = null;
afterEach(async () => {
  await unmount(mounted);
  mounted = null;
  listeners = {};
  (globalThis as unknown as { document: Record<string, unknown> }).document.visibilityState = 'visible';
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

const menuTrigger = (c: HostNode, label: string): HostNode | null =>
  byTag(c, 'button').find((b) => b.getAttribute('aria-haspopup') === 'menu' && b.getAttribute('aria-label') === label) ?? null;
const menuItems = (c: HostNode): string[] => c.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem').map((n) => n.textContent.trim());
const menuItem = (c: HostNode, text: string): HostNode | null =>
  c.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem').find((n) => n.textContent.trim() === text) ?? null;
/** A promise the test settles by hand, so a request can be left in flight. */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve: (v: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// ---- SCIM ---------------------------------------------------------------------------------------
describe('SCIM actions while a request runs', () => {
  const seeded = { entitled: true, enabled: true, baseUrl: 'https://api.example.com/scim/v2/acme', mappings: [] };

  it('lists no action once Rotate token has started, so a second rotation cannot begin', async () => {
    const rotation = deferred<{ token: string }>();
    mocked(scim.enableScim).mockReturnValue(rotation.promise as never);
    mounted = await mountOn(<ScimSettings slug="acme" initialState={seeded} />);
    const c = mounted.container;
    await click(menuTrigger(c, 'SCIM actions'));
    expect(menuItems(c)).toEqual(['Rotate token', 'Disable SCIM']);
    await click(menuItem(c, 'Rotate token'));
    expect(scim.enableScim).toHaveBeenCalledTimes(1);
    // Reopened while the first request is in flight: nothing to pick.
    await click(menuTrigger(c, 'SCIM actions'));
    expect(menuItems(c)).toEqual([]);
    expect(scim.enableScim).toHaveBeenCalledTimes(1);
    expect(scim.disableScim).not.toHaveBeenCalled();
    // Once it lands the token is shown once, and the open menu has its actions back.
    await act(async () => {
      rotation.resolve({ token: 'scim_token_value' });
    });
    await settle();
    expect(byTestId(c, 'modal')?.textContent).toContain('scim_token_value');
    expect(menuItems(c)).toEqual(['Rotate token', 'Disable SCIM']);
  });

  it('the items are disabled while busy and their handlers do nothing even if called', () => {
    const rotate = jest.fn();
    const disable = jest.fn();
    const busy = scimMenuItems(true, rotate, disable);
    expect(busy.map((i) => [i.id, i.disabled])).toEqual([
      ['rotate', true],
      ['disable', true],
    ]);
    for (const item of busy) item.onSelect();
    expect(rotate).not.toHaveBeenCalled();
    expect(disable).not.toHaveBeenCalled();
    const idle = scimMenuItems(false, rotate, disable);
    expect(idle.every((i) => !i.disabled)).toBe(true);
    idle[0].onSelect();
    idle[1].onSelect();
    expect(rotate).toHaveBeenCalledTimes(1);
    expect(disable).toHaveBeenCalledTimes(1);
    // Disable stays last, after a separator.
    expect(idle[1].separatorBefore).toBe(true);
  });
});

describe('SCIM when a read fails', () => {
  const org = (scimEnabled: boolean) => ({ scimEnabled, scimBaseUrl: scimEnabled ? 'https://api.example.com/scim/v2/acme' : null }) as never;
  const plan = (flags: string[]) => ({ entitlements: { featureFlags: flags } }) as never;

  it('says it could not load instead of "Not turned on", and Retry reads again', async () => {
    mocked(getOrganization).mockRejectedValueOnce(new Error('Landfall is briefly unavailable.')).mockResolvedValue(org(false));
    mocked(getSubscription).mockResolvedValue(plan(['scim']));
    mounted = await mountOn(<ScimSettings slug="acme" />);
    const c = mounted.container;
    expect(byTestId(c, 'scim-load-failed')?.textContent).toContain('Landfall is briefly unavailable.');
    expect(byTestId(c, 'scim-panel')?.textContent).toContain('Could not load');
    expect(c.textContent).not.toContain('Not turned on');
    expect(byTestId(c, 'scim-entitlement-unavailable')).toBeNull();
    // Opened by itself, so the failure is not hidden behind a closed row.
    expect(byTestId(c, 'scim-panel')?.getAttribute('open')).not.toBeNull();
    await click(buttonByText(c, 'Retry'));
    expect(getOrganization).toHaveBeenCalledTimes(2);
    expect(byTestId(c, 'scim-load-failed')).toBeNull();
    expect(buttonByText(c, 'Enable SCIM')).not.toBeNull();
    expect(byTestId(c, 'scim-panel')?.textContent).toContain('Off');
  });

  it('a failed mappings read says so with a Retry, not "Loading…" for ever', async () => {
    mocked(getOrganization).mockResolvedValue(org(true));
    mocked(getSubscription).mockResolvedValue(plan(['scim']));
    mocked(scim.listGroupMappings)
      .mockRejectedValueOnce(new Error('Could not load the group mappings.'))
      .mockResolvedValue([{ groupName: 'platform-admins', roleKey: 'admin', updatedAt: '2026-10-17T12:00:00.000Z', updatedBy: null }] as never);
    mounted = await mountOn(<ScimSettings slug="acme" />);
    const c = mounted.container;
    expect(byTestId(c, 'scim-mappings-failed')?.textContent).toContain('Could not load the group mappings.');
    expect(c.textContent).not.toContain('Loading…');
    await click(buttonByText(byTestId(c, 'scim-mappings-failed') as HostNode, 'Retry'));
    expect(byTestId(c, 'scim-mappings-failed')).toBeNull();
    expect(c.textContent).toContain('platform-admins');
  });
});

describe('Email domains when the read fails', () => {
  it('says it could not load instead of "None", and Retry shows the domains', async () => {
    mocked(api.listDomainClaims)
      .mockRejectedValueOnce(new Error('Landfall is briefly unavailable.'))
      .mockResolvedValue([
        { domain: 'acme.example.com', status: 'verified', recordName: '_landfall.acme.example.com', recordType: 'TXT', recordValue: 'v', verifiedAt: TESTED_AT, lastCheckedAt: null },
      ] as never);
    mounted = await mountOn(<DomainClaims slug="acme" />);
    const c = mounted.container;
    expect(byTestId(c, 'domains-load-failed')?.textContent).toContain('Landfall is briefly unavailable.');
    expect(byTestId(c, 'domains-panel')?.textContent).toContain('Could not load');
    expect(byTestId(c, 'domains-panel')?.textContent).not.toContain('None');
    expect(byTestId(c, 'domains-panel')?.getAttribute('open')).not.toBeNull();
    await click(buttonByText(c, 'Retry'));
    expect(byTestId(c, 'domains-load-failed')).toBeNull();
    expect(c.textContent).toContain('acme.example.com');
    expect(byTestId(c, 'domains-panel')?.textContent).toContain('1 verified');
  });
});

describe('Guest access when the read fails', () => {
  it('draws no switch (it would read Off for a setting that may be on), says why, and Retry shows the real state', async () => {
    mocked(api.getGuestJoin).mockRejectedValueOnce(new Error('Landfall is briefly unavailable.')).mockResolvedValue({ guestJoinEnabled: true } as never);
    mounted = await mountOn(<GuestJoinConfig slug="acme" />);
    const c = mounted.container;
    expect(byTag(c, 'button').filter((b) => b.getAttribute('role') === 'switch')).toHaveLength(0);
    expect(c.textContent).toContain('Landfall is briefly unavailable.');
    expect(c.textContent).not.toContain('Off. Only signed-in members can join.');
    await click(buttonByText(c, 'Retry'));
    expect(api.getGuestJoin).toHaveBeenCalledTimes(2);
    expect(byTag(c, 'button').filter((b) => b.getAttribute('role') === 'switch')).toHaveLength(1);
    expect(c.textContent).toContain('On. People without an account can join by share link.');
    expect(c.textContent).not.toContain('Landfall is briefly unavailable.');
  });
});

// ---- email domains --------------------------------------------------------------------------------
describe('Email domain actions while a request runs', () => {
  const claim = (domain: string, status: DomainClaimView['status']): DomainClaimView => ({
    domain,
    status,
    recordName: `_landfall.${domain}`,
    recordType: 'TXT',
    recordValue: 'landfall-verify=abc',
    verifiedAt: status === 'verified' ? TESTED_AT : null,
    lastCheckedAt: null,
  });

  it('lists no action once Remove domain has started', async () => {
    const removal = deferred<void>();
    mocked(api.revokeDomain).mockReturnValue(removal.promise as never);
    mocked(api.listDomainClaims).mockResolvedValue([]);
    mounted = await mountOn(<DomainClaims slug="acme" initialClaims={[claim('acme.example.com', 'verified')]} />);
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for acme.example.com'));
    expect(menuItems(c)).toEqual(['Remove domain']);
    await click(menuItem(c, 'Remove domain'));
    expect(api.revokeDomain).toHaveBeenCalledTimes(1);
    await click(menuTrigger(c, 'Actions for acme.example.com'));
    expect(menuItems(c)).toEqual([]);
    expect(api.revokeDomain).toHaveBeenCalledTimes(1);
    await act(async () => {
      removal.resolve();
    });
    await settle();
    expect(c.textContent).toContain('Removed acme.example.com.');
  });

  it('the item is disabled while busy and its handler does nothing even if called', () => {
    const remove = jest.fn();
    const [busy] = domainMenuItems(true, remove);
    expect(busy.disabled).toBe(true);
    busy.onSelect();
    expect(remove).not.toHaveBeenCalled();
    const [idle] = domainMenuItems(false, remove);
    expect(idle.disabled).toBe(false);
    idle.onSelect();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});

// ---- the identity provider -------------------------------------------------------------------------
describe('Single sign-on after a test sign-in', () => {
  it('reads the provider again when the person comes back, so Activate appears without a reload', async () => {
    const open = jest.spyOn(orgHost(), 'openExternal');
    mocked(api.getIdentityProvider).mockResolvedValue(VERIFIED);
    mocked(api.startProviderTest).mockResolvedValue({ redirectUrl: 'https://acme.okta.com/authorize?x=1' } as never);
    mounted = await mountOn(<IdentityProviderSettings slug="acme" />);
    const c = mounted.container;
    expect(api.getIdentityProvider).toHaveBeenCalledTimes(1);
    expect(buttonByText(c, 'Run a test sign-in')).not.toBeNull();
    expect(buttonByText(c, 'Check again')).toBeNull();
    // Nothing listens until a test has been started.
    expect(on('window', 'focus')).toHaveLength(0);

    await click(buttonByText(c, 'Run a test sign-in'));
    expect(open).toHaveBeenCalledWith('https://acme.okta.com/authorize?x=1');
    expect(buttonByText(c, 'Check again')).not.toBeNull();
    expect(on('window', 'focus')).toHaveLength(1);
    expect(on('document', 'visibilitychange')).toHaveLength(1);

    // Back in this tab before the callback has been recorded: quiet, still waiting.
    await fire('window', 'focus');
    expect(api.getIdentityProvider).toHaveBeenCalledTimes(2);
    expect(buttonByText(c, 'Activate for everyone')).toBeNull();
    expect(buttonByText(c, 'Check again')).not.toBeNull();

    // The callback is recorded; coming back reads it, and Activate takes over.
    mocked(api.getIdentityProvider).mockResolvedValue(TESTED);
    await fire('window', 'focus');
    expect(buttonByText(c, 'Activate for everyone')).not.toBeNull();
    expect(buttonByText(c, 'Run a test sign-in')).toBeNull();
    expect(buttonByText(c, 'Check again')).toBeNull();
    expect(c.textContent).toContain('Test sign-in completed. You can activate the provider now.');
    expect(c.textContent).toContain('Completed by Ada Example');
    // Done listening.
    expect(on('window', 'focus')).toHaveLength(0);
    expect(on('document', 'visibilitychange')).toHaveLength(0);
  });

  it('does not read while the tab is hidden, and reads when it becomes visible', async () => {
    mocked(api.getIdentityProvider).mockResolvedValue(VERIFIED);
    mocked(api.startProviderTest).mockResolvedValue({ redirectUrl: 'https://acme.okta.com/authorize' } as never);
    mounted = await mountOn(<IdentityProviderSettings slug="acme" />);
    await click(buttonByText(mounted.container, 'Run a test sign-in'));
    const document = (globalThis as unknown as { document: Record<string, unknown> }).document;
    document.visibilityState = 'hidden';
    await fire('document', 'visibilitychange');
    expect(api.getIdentityProvider).toHaveBeenCalledTimes(1);
    document.visibilityState = 'visible';
    mocked(api.getIdentityProvider).mockResolvedValue(TESTED);
    await fire('document', 'visibilitychange');
    expect(api.getIdentityProvider).toHaveBeenCalledTimes(2);
    expect(buttonByText(mounted.container, 'Activate for everyone')).not.toBeNull();
  });

  it('Check again reads on request and says when the test is not recorded yet', async () => {
    mocked(api.getIdentityProvider).mockResolvedValue(VERIFIED);
    mocked(api.startProviderTest).mockResolvedValue({ redirectUrl: 'https://acme.okta.com/authorize' } as never);
    mounted = await mountOn(<IdentityProviderSettings slug="acme" />);
    const c = mounted.container;
    await click(buttonByText(c, 'Run a test sign-in'));
    await click(buttonByText(c, 'Check again'));
    expect(api.getIdentityProvider).toHaveBeenCalledTimes(2);
    expect(c.textContent).toContain('No completed test sign-in yet. Finish it in the other tab, then check again.');
    mocked(api.getIdentityProvider).mockResolvedValue(TESTED);
    await click(buttonByText(c, 'Check again'));
    expect(c.textContent).toContain('Test sign-in completed. You can activate the provider now.');
    expect(buttonByText(c, 'Activate for everyone')).not.toBeNull();
  });

  it('a failed read on request is reported, and a failed background read is not', async () => {
    mocked(api.getIdentityProvider).mockResolvedValue(VERIFIED);
    mocked(api.startProviderTest).mockResolvedValue({ redirectUrl: 'https://acme.okta.com/authorize' } as never);
    mounted = await mountOn(<IdentityProviderSettings slug="acme" />);
    const c = mounted.container;
    await click(buttonByText(c, 'Run a test sign-in'));
    mocked(api.getIdentityProvider).mockRejectedValue(new Error('The identity provider is unreachable.'));
    await fire('window', 'focus');
    expect(c.textContent).not.toContain('unreachable');
    await click(buttonByText(c, 'Check again'));
    expect(c.textContent).toContain('The identity provider is unreachable.');
  });

  it('lists no Re-validate while one is running', async () => {
    const run = deferred<TenantIdpView>();
    mocked(api.getIdentityProvider).mockResolvedValue(VERIFIED);
    mocked(api.revalidateProvider).mockReturnValue(run.promise as never);
    mounted = await mountOn(<IdentityProviderSettings slug="acme" />);
    const c = mounted.container;
    await click(menuTrigger(c, 'Provider actions'));
    expect(menuItems(c)).toEqual(['Re-validate', 'Rotate secret', 'Remove']);
    await click(menuItem(c, 'Re-validate'));
    expect(api.revalidateProvider).toHaveBeenCalledTimes(1);
    await click(menuTrigger(c, 'Provider actions'));
    expect(menuItems(c)).not.toContain('Re-validate');
    expect(api.revalidateProvider).toHaveBeenCalledTimes(1);
    await act(async () => {
      run.resolve(VERIFIED);
    });
    await settle();
    // The menu was left open, and has it back.
    expect(menuItems(c)).toContain('Re-validate');
  });
});

describe('testReadOutcome', () => {
  it('is done, with a line, once the server has recorded the test', () => {
    expect(testReadOutcome({ testedAt: TESTED_AT }, false)).toEqual({ done: true, notice: 'Test sign-in completed. You can activate the provider now.' });
    expect(testReadOutcome({ testedAt: TESTED_AT }, true).done).toBe(true);
  });

  it('stays quiet in the background until then, and answers a person who asked', () => {
    expect(testReadOutcome({ testedAt: null }, false)).toEqual({ done: false, notice: null });
    expect(testReadOutcome({ testedAt: null }, true)).toEqual({ done: false, notice: 'No completed test sign-in yet. Finish it in the other tab, then check again.' });
  });
});
