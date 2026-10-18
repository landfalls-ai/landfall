// yourSettings.test.tsx — Your settings, reshaped by specs/20261018-ui-overhaul
// (T069, FR-009 to FR-011, FR-024). Jest + string renders for what each tab shows,
// and `testing/hostNode` (a mount onto a minimal host, no jsdom) for what a click
// does: the appearance switch, a row menu, the revoke question. The API modules and
// the theme module are mocked, so no request is made and no <html> is touched.
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('../../theme/theme', () => ({
  getStoredChoice: jest.fn(() => 'system'),
  setTheme: jest.fn(),
}));
jest.mock('../../api', () => ({
  updateProfile: jest.fn(),
}));
jest.mock('@landfall/warroom-ui/src/api/assistants', () => ({
  connectorUrlFor: (slug: string) => `https://api.example.test/o/${slug}/mcp`,
  listAssistants: jest.fn(),
  revokeAssistant: jest.fn(),
}));
// The dialog is a Radix Dialog, which needs a real DOM to mount. Its own render is checked below
// through the real module; the flows here only need to open it, read it and answer it.
jest.mock('../shared/ConfirmDialog', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ConfirmDialog: (p: { message: string; confirmLabel: string; busy?: boolean; error?: string | null; onConfirm: () => void; onCancel: () => void }) =>
      R.createElement(
        'div',
        { 'data-testid': 'confirm', 'data-busy': p.busy ? 'true' : 'false' },
        R.createElement('p', null, p.message),
        p.error ? R.createElement('p', { role: 'alert', 'data-testid': 'confirm-error' }, p.error) : null,
        R.createElement('button', { onClick: p.onCancel }, 'Cancel'),
        R.createElement('button', { onClick: p.onConfirm }, p.confirmLabel),
      ),
  };
});
jest.mock('../../api/apiKeys', () => ({
  listApiKeys: jest.fn(),
  createApiKey: jest.fn(),
  revokeApiKey: jest.fn(),
}));

import type { ConnectedAssistant } from '@landfall/warroom-ui/src/api/assistants';
import { listAssistants, revokeAssistant } from '@landfall/warroom-ui/src/api/assistants';
import { createApiKey, listApiKeys, revokeApiKey, type ApiKeySummary } from '../../api/apiKeys';
import { getStoredChoice, setTheme } from '../../theme/theme';
const { ConfirmDialog } = jest.requireActual<typeof import('../shared/ConfirmDialog')>('../shared/ConfirmDialog');
import { buttonByText, byRole, byTag, byTestId, click, installHostGlobals, mountOn, settle, unmount, type Mounted } from '../../testing/hostNode';
import { APPEARANCE_ITEMS, ProfilePanel, canSaveName, themeChoiceOf } from './ProfileSettings';
import { ConnectedAssistants, revokeAssistantMessage } from './ConnectedAssistants';
import { ApiKeys, NewKeyDialog, revokeKeyMessage } from './ApiKeys';
import { accessLabel, groupAssistants, lastUsedLabel, relativeAge, revokedCount, scopeLabel, visibleKeys } from './yourSettingsModel';

const NOW = Date.parse('2026-10-18T12:00:00Z');
const html = (e: React.ReactElement): string => renderToStaticMarkup(e);
const visibleText = (out: string): string => out.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const wordCount = (t: string): number => t.split(' ').filter(Boolean).length;
const longestParagraph = (out: string): number =>
  Math.max(0, ...[...out.matchAll(/<p[^>]*>([^<]*)<\/p>/g)].map((m) => wordCount(m[1].trim())));

function withClient(el: React.ReactElement, me: { displayName: string | null; email: string } | null = { displayName: 'Ada', email: 'ada@example.test' }): React.ReactElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (me) client.setQueryData(['me'], { ...me, analyticsId: null });
  return <QueryClientProvider client={client}>{el}</QueryClientProvider>;
}

beforeAll(() => {
  installHostGlobals();
  // A row menu in a DataTable listens on `window` while it is open.
  const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
  w.addEventListener ??= () => undefined;
  w.removeEventListener ??= () => undefined;
  // The focus-return helper (a dialog opening) asks `instanceof HTMLElement`.
  (globalThis as unknown as { HTMLElement?: unknown }).HTMLElement ??= class HTMLElement {};
});

// ---- model ---------------------------------------------------------------------
describe('relative time', () => {
  it('reads as a short age, and as a count of months or years once it is old', () => {
    expect(relativeAge('2026-10-18T11:59:40Z', NOW)).toBe('just now');
    expect(relativeAge('2026-10-18T11:26:00Z', NOW)).toBe('34m ago');
    expect(relativeAge('2026-10-18T07:00:00Z', NOW)).toBe('5h ago');
    expect(relativeAge('2026-10-08T12:00:00Z', NOW)).toBe('10d ago');
    expect(relativeAge('2026-07-18T12:00:00Z', NOW)).toBe('3 months ago');
    expect(relativeAge('2026-09-01T12:00:00Z', NOW)).toBe('1 month ago');
    expect(relativeAge('2025-09-01T12:00:00Z', NOW)).toBe('1 year ago');
    expect(relativeAge('2023-10-18T12:00:00Z', NOW)).toBe('3 years ago');
  });
  it('reads in months until a full year has passed, never as 0 years', () => {
    const daysAgo = (d: number): string => new Date(NOW - d * 86_400_000).toISOString();
    expect(relativeAge(daysAgo(44), NOW)).toBe('44d ago');
    expect(relativeAge(daysAgo(45), NOW)).toBe('1 month ago');
    expect(relativeAge(daysAgo(359), NOW)).toBe('11 months ago');
    expect(relativeAge(daysAgo(360), NOW)).toBe('11 months ago');
    expect(relativeAge(daysAgo(364), NOW)).toBe('11 months ago');
    expect(relativeAge(daysAgo(365), NOW)).toBe('1 year ago');
    expect(relativeAge(daysAgo(729), NOW)).toBe('1 year ago');
    expect(relativeAge(daysAgo(730), NOW)).toBe('2 years ago');
    for (let d = 0; d <= 1500; d += 1) expect(relativeAge(daysAgo(d), NOW)).not.toMatch(/^0 |\b0 years?\b|\b12 months/);
  });
  it('is empty for nothing and "Never" in the cell', () => {
    expect(relativeAge(null, NOW)).toBe('');
    expect(relativeAge('not a date', NOW)).toBe('');
    expect(lastUsedLabel(null, NOW)).toBe('Never');
    expect(lastUsedLabel('2026-10-18T11:00:00Z', NOW)).toBe('1h ago');
  });
});

const A = (over: Partial<ConnectedAssistant> & Pick<ConnectedAssistant, 'id' | 'clientNameAsDeclared'>): ConnectedAssistant => ({
  organization: 'Landfall',
  incident: null,
  scopes: ['mcp:read', 'mcp:ack'],
  createdAt: '2026-08-01T00:00:00Z',
  lastUsedAt: null,
  connectorUrl: 'https://api.example.test/o/acme/mcp',
  ...over,
});
const FIVE_CLAUDES = ['a', 'b', 'c', 'd', 'e'].map((n, i) => A({ id: `claude-${n}`, clientNameAsDeclared: 'Claude', lastUsedAt: `2026-09-0${i + 1}T10:00:00Z` }));
const LIST: ConnectedAssistant[] = [
  A({ id: 'v', clientNameAsDeclared: 'final-verify', scopes: ['mcp:read'] }),
  ...FIVE_CLAUDES,
  A({ id: 'x', clientNameAsDeclared: 'diagnostic-test-client-2', scopes: ['mcp:read'] }),
];

describe('connected assistants model', () => {
  it('words access and scope plainly', () => {
    expect(accessLabel(['mcp:read'])).toBe('Read only');
    expect(accessLabel(['mcp:read', 'mcp:ack'])).toBe('Read + acknowledge');
    expect(scopeLabel({ incident: null, organization: 'Landfall' })).toBe('Landfall');
    expect(scopeLabel({ incident: 'Checkout outage', organization: 'Landfall' })).toBe('Checkout outage only');
  });

  it('groups by the name an app gave itself: one heading row with the count, then its connections newest first', () => {
    const rows = groupAssistants(LIST);
    // Apps A to Z: Claude, diagnostic-test-client-2, final-verify.
    expect(rows.map((r) => (r.kind === 'group' ? `group:${r.name}:${r.count}` : `item:${r.assistant.id}`))).toEqual([
      'group:Claude:5',
      'item:claude-e',
      'item:claude-d',
      'item:claude-c',
      'item:claude-b',
      'item:claude-a',
      'item:x',
      'item:v',
    ]);
    const group = rows[0];
    expect(group.kind === 'group' && group.access).toBe('Read + acknowledge');
    expect(group.kind === 'group' && group.lastUsedAt).toBe('2026-09-05T10:00:00Z');
  });

  it('shows the name on a single connection and not under a heading that already says it', () => {
    const rows = groupAssistants(LIST);
    const under = rows.filter((r) => r.kind === 'item' && r.assistant.clientNameAsDeclared === 'Claude');
    expect(under.every((r) => r.kind === 'item' && !r.showName)).toBe(true);
    const single = rows.find((r) => r.kind === 'item' && r.assistant.id === 'v');
    expect(single?.kind === 'item' && single.showName).toBe(true);
  });

  it('says "Mixed" when a group does not share one access level, and ignores letter case in the name', () => {
    const rows = groupAssistants([A({ id: '1', clientNameAsDeclared: 'Claude' }), A({ id: '2', clientNameAsDeclared: 'claude', scopes: ['mcp:read'] })]);
    expect(rows[0]).toMatchObject({ kind: 'group', count: 2, access: 'Mixed' });
  });

  it('is empty for nothing', () => {
    expect(groupAssistants([])).toEqual([]);
  });
});

const K = (over: Partial<ApiKeySummary> & Pick<ApiKeySummary, 'id' | 'name'>): ApiKeySummary => ({
  lastFour: '7402',
  createdAt: '2026-08-01T00:00:00Z',
  lastUsedAt: null,
  revokedAt: null,
  ...over,
});

describe('api keys model', () => {
  const keys = [K({ id: '1', name: 'ci' }), K({ id: '2', name: 'old', revokedAt: '2026-08-11T19:07:51Z' })];
  it('hides revoked keys until asked', () => {
    expect(visibleKeys(keys, false).map((k) => k.id)).toEqual(['1']);
    expect(visibleKeys(keys, true).map((k) => k.id)).toEqual(['1', '2']);
    expect(revokedCount(keys)).toBe(1);
    expect(revokedCount([keys[0]])).toBe(0);
  });
});

// ---- profile -------------------------------------------------------------------
describe('Profile', () => {
  it('Save is on only for a new, non-empty name', () => {
    expect(canSaveName('Ada', 'Ada')).toBe(false);
    expect(canSaveName('  Ada ', 'Ada')).toBe(false);
    expect(canSaveName('Ada L', 'Ada')).toBe(true);
    expect(canSaveName('   ', 'Ada')).toBe(false);
    expect(canSaveName('Ada', null)).toBe(true);
  });

  it('the appearance choices are Light, Dark, System, and anything else is System', () => {
    expect(APPEARANCE_ITEMS.map((i) => i.label)).toEqual(['Light', 'Dark', 'System']);
    expect(themeChoiceOf('light')).toBe('light');
    expect(themeChoiceOf('dark')).toBe('dark');
    expect(themeChoiceOf('system')).toBe('system');
    expect(themeChoiceOf('sepia')).toBe('system');
  });

  const out = html(withClient(<ProfilePanel />));

  it('has no card title: the tab names it', () => {
    expect(out).not.toContain('Your profile');
    expect(out).not.toMatch(/<h[12]/);
  });

  it('shows the name as a labelled, editable input with its explanation in an info tip', () => {
    expect(out).toMatch(/<label[^>]*>Display name<\/label>/);
    expect(out).toMatch(/<input[^>]*id="profile-display-name"[^>]*value="Ada"/);
    expect(out).not.toMatch(/<input[^>]*id="profile-display-name"[^>]*disabled/);
    expect(out).toContain('aria-label="About your display name"');
    expect(out).not.toContain('This is how your name appears');
  });

  it('shows the email as a plain locked row, not a greyed input', () => {
    expect(out).toContain('ada@example.test');
    expect(out).toContain('data-testid="profile-email"');
    expect(out).not.toMatch(/<input[^>]*ada@example\.test/);
    expect(out).not.toMatch(/\sid="profile-email"/);
  });

  it('shows Appearance as Light, Dark, System with the stored choice selected, outside the Save form', () => {
    expect(out).toContain('aria-label="Appearance"');
    expect(out).toMatch(/aria-selected="true"[^>]*>[^]*?<span[^>]*>System<\/span>/);
    for (const label of ['Light', 'Dark', 'System']) expect(out).toContain(`>${label}<`);
    expect(out).not.toContain('Toggle light/dark theme');
    // The appearance row comes after the Save row and is not inside the name's field.
    expect(out.indexOf('>Save<')).toBeLessThan(out.indexOf('data-testid="profile-appearance"'));
  });

  it('keeps Save off until the name changes', () => {
    expect(out).toMatch(/<button[^>]*disabled[^>]*>Save<\/button>/);
  });

  it('keeps its help words and paragraphs inside the budget', () => {
    expect(wordCount(visibleText(out))).toBeLessThanOrEqual(40);
    expect(longestParagraph(out)).toBeLessThanOrEqual(20);
  });

  describe('appearance applies at once', () => {
    let mounted: Mounted | null = null;
    afterEach(async () => {
      await unmount(mounted);
      mounted = null;
      jest.clearAllMocks();
    });

    it('choosing Dark stores it now and marks it selected, with no Save', async () => {
      mounted = await mountOn(withClient(<ProfilePanel />));
      const tabs = byRole(mounted.container, 'tab');
      expect(tabs.map((t) => t.textContent)).toEqual(['Light', 'Dark', 'System']);
      expect(tabs[2].getAttribute('aria-selected')).toBe('true');
      await click(tabs[1]);
      expect(setTheme).toHaveBeenCalledWith('dark');
      expect(byRole(mounted.container, 'tab')[1].getAttribute('aria-selected')).toBe('true');
      expect(byRole(mounted.container, 'tab')[2].getAttribute('aria-selected')).toBe('false');
    });

    it('starts on the stored choice', async () => {
      (getStoredChoice as jest.Mock).mockReturnValueOnce('dark');
      mounted = await mountOn(withClient(<ProfilePanel />));
      expect(byRole(mounted.container, 'tab')[1].getAttribute('aria-selected')).toBe('true');
    });
  });
});

// ---- connected assistants ------------------------------------------------------
describe('Connected assistants', () => {
  let mounted: Mounted | null = null;
  beforeEach(() => {
    (listAssistants as jest.Mock).mockResolvedValue(LIST);
    (revokeAssistant as jest.Mock).mockResolvedValue(undefined);
  });
  afterEach(async () => {
    await unmount(mounted);
    mounted = null;
    jest.clearAllMocks();
  });
  const menuTriggers = (c: Mounted['container']) => byTag(c, 'button').filter((b) => b.getAttribute('aria-haspopup') === 'menu');
  const menuItems = (c: Mounted['container']) => c.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem');

  it('shows the URL with an outlined Copy, the tip, and no title or intro paragraph', () => {
    const out = html(<ConnectedAssistants slug="acme" />);
    expect(out).toContain('https://api.example.test/o/acme/mcp');
    expect(out).toMatch(/ds-btn--outline[^>]*aria-label="Copy connector URL"|aria-label="Copy connector URL"[^>]*ds-btn--outline/);
    expect(out).toContain('aria-label="How to connect an assistant"');
    expect(out).not.toContain('<h1');
    expect(out).not.toContain('Add this URL to Claude to get a read-only view');
    expect(longestParagraph(out)).toBeLessThanOrEqual(20);
  });

  it('lists connections in one table grouped by app, with the self-declared header and no "An app calling itself"', async () => {
    mounted = await mountOn(<ConnectedAssistants slug="acme" />);
    const text = mounted.container.textContent;
    expect(text).toContain('Name (self-declared)');
    expect(text).toContain('Claude (5)');
    expect(text).toContain('final-verify');
    expect(text).toContain('diagnostic-test-client-2');
    expect(text).toContain('Access');
    expect(text).toContain('Last used');
    expect(text).toContain('Read + acknowledge');
    expect(text).toContain('Read only');
    expect(text).not.toContain('An app calling itself');
    // Seven connections, one heading row: eight rows in the body.
    expect(byTag(mounted.container, 'tr').length).toBe(1 + 8);
    // Only connections have a menu, never the heading row.
    expect(menuTriggers(mounted.container)).toHaveLength(7);
  });

  it('Revoke is in the row menu, asks first, and revokes only after the question is confirmed', async () => {
    mounted = await mountOn(<ConnectedAssistants slug="acme" />);
    await click(menuTriggers(mounted.container)[0]);
    const items = menuItems(mounted.container);
    expect(items.map((i) => i.textContent)).toEqual(['Revoke']);
    await click(items[0]);
    // The question names the app and says what happens; nothing was revoked yet.
    expect(revokeAssistant).not.toHaveBeenCalled();
    expect(mounted.container.textContent).toContain('Revoke access for Claude? It stops working immediately.');
    await click(buttonByText(mounted.container, 'Cancel'));
    expect(revokeAssistant).not.toHaveBeenCalled();
    await click(menuTriggers(mounted.container)[0]);
    await click(menuItems(mounted.container)[0]);
    await click(buttonByText(mounted.container, 'Revoke access'));
    expect(revokeAssistant).toHaveBeenCalledWith('claude-e');
  });

  it('a failed revoke keeps the question open and reports inside it, not above the table', async () => {
    (revokeAssistant as jest.Mock).mockRejectedValueOnce(new Error('You do not have access to do that.'));
    mounted = await mountOn(<ConnectedAssistants slug="acme" />);
    const c = mounted.container;
    await click(menuTriggers(c)[0]);
    await click(menuItems(c)[0]);
    await click(buttonByText(c, 'Revoke access'));
    expect(revokeAssistant).toHaveBeenCalledTimes(1);
    expect(byTestId(c, 'confirm')).not.toBeNull();
    expect(byTestId(c, 'confirm-error')?.textContent).toBe('You do not have access to do that.');
    // The one alert on the page is the one in the dialog.
    expect(byRole(c, 'alert')).toHaveLength(1);
    // Trying again can succeed, and then the question goes.
    await click(buttonByText(c, 'Revoke access'));
    expect(revokeAssistant).toHaveBeenCalledTimes(2);
    expect(byTestId(c, 'confirm')).toBeNull();
  });

  it('holds the question open and busy while the revoke is in flight, and closes it only once it resolves', async () => {
    let release: () => void = () => undefined;
    (revokeAssistant as jest.Mock).mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)));
    mounted = await mountOn(<ConnectedAssistants slug="acme" />);
    const c = mounted.container;
    await click(menuTriggers(c)[0]);
    await click(menuItems(c)[0]);
    expect(byTestId(c, 'confirm')?.getAttribute('data-busy')).toBe('false');
    await click(buttonByText(c, 'Revoke access'));
    expect(byTestId(c, 'confirm')?.getAttribute('data-busy')).toBe('true');
    await act(async () => release());
    await settle();
    expect(byTestId(c, 'confirm')).toBeNull();
  });

  it('cancelling after a failure forgets it', async () => {
    (revokeAssistant as jest.Mock).mockRejectedValueOnce(new Error('You do not have access to do that.'));
    mounted = await mountOn(<ConnectedAssistants slug="acme" />);
    const c = mounted.container;
    await click(menuTriggers(c)[0]);
    await click(menuItems(c)[0]);
    await click(buttonByText(c, 'Revoke access'));
    await click(buttonByText(c, 'Cancel'));
    expect(byTestId(c, 'confirm')).toBeNull();
    await click(menuTriggers(c)[0]);
    await click(menuItems(c)[0]);
    expect(byTestId(c, 'confirm')).not.toBeNull();
    expect(byTestId(c, 'confirm-error')).toBeNull();
  });

  it('says so when nothing is connected', async () => {
    (listAssistants as jest.Mock).mockResolvedValue([]);
    mounted = await mountOn(<ConnectedAssistants slug="acme" />);
    expect(mounted.container.textContent).toContain('No assistants connected');
    expect(menuTriggers(mounted.container)).toHaveLength(0);
  });

  it('the revoke message carries the consequence, with the name the app gave itself', () => {
    expect(revokeAssistantMessage({ clientNameAsDeclared: 'final-verify' })).toBe('Revoke access for final-verify? It stops working immediately.');
  });
});

describe('ConfirmDialog', () => {
  const out = html(<ConfirmDialog title="Revoke access" message="Revoke access for Claude? It stops working immediately." confirmLabel="Revoke access" onConfirm={() => undefined} onCancel={() => undefined} />);
  it('shows the consequence as visible text, Cancel first, and the one danger button', () => {
    expect(out).toContain('Revoke access for Claude? It stops working immediately.');
    expect(out.indexOf('>Cancel<')).toBeLessThan(out.lastIndexOf('>Revoke access<'));
    expect(out.match(/ds-btn--danger/g)).toHaveLength(1);
    expect(out).toContain('role="dialog"');
  });
  it('shows a longer message as short paragraphs, and an approval with a primary button', () => {
    const two = html(<ConfirmDialog title="Approve" message={['First sentence.', 'Second sentence.']} confirmLabel="Approve it" confirmVariant="primary" onConfirm={() => undefined} onCancel={() => undefined} />);
    expect(two.match(/<p class="cd-message">/g)).toHaveLength(2);
    expect(two).toContain('ds-btn--primary');
    expect(two).not.toContain('ds-btn--danger');
  });
  it('is off while working', () => {
    const busy = html(<ConfirmDialog title="t" message="m" confirmLabel="Revoke access" busy onConfirm={() => undefined} onCancel={() => undefined} />);
    expect(busy.match(/<button[^>]*disabled/g)?.length).toBeGreaterThanOrEqual(2);
    expect(busy).toContain('Working…');
  });
});

// ---- API keys ------------------------------------------------------------------
describe('API keys', () => {
  let mounted: Mounted | null = null;
  const KEYS = [K({ id: 'k1', name: 'ci-nightly', lastUsedAt: '2026-10-18T11:00:00Z' }), K({ id: 'k2', name: 'kj', lastFour: '7402', revokedAt: '2026-08-11T19:07:51Z' })];
  beforeEach(() => {
    (listApiKeys as jest.Mock).mockResolvedValue(KEYS);
    (revokeApiKey as jest.Mock).mockResolvedValue(undefined);
    (createApiKey as jest.Mock).mockResolvedValue({ ...K({ id: 'k3', name: 'new' }), key: 'lf_secret_value' });
  });
  afterEach(async () => {
    await unmount(mounted);
    mounted = null;
    jest.clearAllMocks();
  });
  const menuTriggers = (c: Mounted['container']) => byTag(c, 'button').filter((b) => b.getAttribute('aria-haspopup') === 'menu');
  const menuItems = (c: Mounted['container']) => c.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem');

  it('has a real "Key name" label, a primary "New key", and the intro as an info tip', () => {
    const out = html(<ApiKeys slug="acme" />);
    expect(out).toMatch(/<label[^>]*>Key name<\/label>/);
    expect(out).toMatch(/<input[^>]*placeholder="e\.g\. ci-nightly-report"[^>]*id="[^"]*"/);
    expect(out).toMatch(/<button type="submit" class="ds-btn ds-btn--primary"[^>]*>New key<\/button>/);
    expect(out).toContain('aria-label="About API keys"');
    expect(out).not.toContain('<h1');
    expect(out).not.toContain('headless use of the CLI');
    expect(longestParagraph(out)).toBeLessThanOrEqual(20);
  });

  it('lists live keys with Name, Last four and Last used, and hides revoked ones behind "Show revoked"', async () => {
    mounted = await mountOn(<ApiKeys slug="acme" />);
    const text = mounted.container.textContent;
    expect(text).toContain('Name');
    expect(text).toContain('Last four');
    expect(text).toContain('Last used');
    expect(text).toContain('ci-nightly');
    expect(text).toContain('…7402');
    expect(text).not.toContain('kj');
    expect(text).toContain('Show revoked (1)');
    expect(byRole(mounted.container, 'switch')).toHaveLength(1);
    await click(byRole(mounted.container, 'switch')[0]);
    expect(mounted.container.textContent).toContain('kj');
    expect(mounted.container.textContent).toContain('Revoked');
    // A revoked key has no menu: only the live one does.
    expect(menuTriggers(mounted.container)).toHaveLength(1);
  });

  it('has no "Show revoked" toggle when nothing is revoked', async () => {
    (listApiKeys as jest.Mock).mockResolvedValue([KEYS[0]]);
    mounted = await mountOn(<ApiKeys slug="acme" />);
    expect(byRole(mounted.container, 'switch')).toHaveLength(0);
  });

  it('Revoke asks first and then revokes that key', async () => {
    mounted = await mountOn(<ApiKeys slug="acme" />);
    await click(menuTriggers(mounted.container)[0]);
    await click(menuItems(mounted.container)[0]);
    expect(revokeApiKey).not.toHaveBeenCalled();
    expect(mounted.container.textContent).toContain('Revoke ci-nightly? Scripts using it stop working immediately.');
    await click(buttonByText(mounted.container, 'Revoke key'));
    expect(revokeApiKey).toHaveBeenCalledWith('acme', 'k1');
  });

  it('a failed revoke keeps the question open and reports inside it, not above the table', async () => {
    (revokeApiKey as jest.Mock).mockRejectedValueOnce(new Error('You do not have access to do that.'));
    mounted = await mountOn(<ApiKeys slug="acme" />);
    const c = mounted.container;
    await click(menuTriggers(c)[0]);
    await click(menuItems(c)[0]);
    await click(buttonByText(c, 'Revoke key'));
    expect(revokeApiKey).toHaveBeenCalledTimes(1);
    expect(byTestId(c, 'confirm-error')?.textContent).toBe('You do not have access to do that.');
    expect(byRole(c, 'alert')).toHaveLength(1);
    await click(buttonByText(c, 'Revoke key'));
    expect(revokeApiKey).toHaveBeenCalledTimes(2);
    expect(byTestId(c, 'confirm')).toBeNull();
  });

  it('holds the question open and busy while the revoke is in flight, and closes it only once it resolves', async () => {
    let release: () => void = () => undefined;
    (revokeApiKey as jest.Mock).mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)));
    mounted = await mountOn(<ApiKeys slug="acme" />);
    const c = mounted.container;
    await click(menuTriggers(c)[0]);
    await click(menuItems(c)[0]);
    expect(byTestId(c, 'confirm')?.getAttribute('data-busy')).toBe('false');
    await click(buttonByText(c, 'Revoke key'));
    expect(byTestId(c, 'confirm')?.getAttribute('data-busy')).toBe('true');
    await act(async () => release());
    await settle();
    expect(byTestId(c, 'confirm')).toBeNull();
  });

  it('New key keeps its fill while a key is being made, and is off only while the name is empty', async () => {
    (createApiKey as jest.Mock).mockReturnValue(new Promise(() => undefined));
    mounted = await mountOn(<ApiKeys slug="acme" />);
    const c = mounted.container;
    const newKey = (): ReturnType<typeof buttonByText> => buttonByText(c, 'New key') ?? buttonByText(c, 'Creating…');
    expect(newKey()?.getAttribute('disabled')).not.toBeNull();
    expect(newKey()?.getAttribute('aria-busy')).toBeNull();
    const nameInput = byTag(c, 'input')[0];
    const onChange = nameInput.reactProps()['onChange'] as (e: unknown) => void;
    await act(async () => {
      onChange({ target: { value: 'ci-nightly-report' } });
    });
    expect(newKey()?.getAttribute('disabled')).toBeNull();
    const form = byTag(c, 'form')[0];
    await act(async () => {
      (form.reactProps()['onSubmit'] as (e: unknown) => void)({ preventDefault: () => undefined });
    });
    // In flight: busy (filled, aria-busy), not the dashed "unavailable" look.
    expect(buttonByText(c, 'Creating…')?.getAttribute('aria-busy')).toBe('true');
  });

  it('the revoke message carries the consequence', () => {
    expect(revokeKeyMessage({ name: 'ci' })).toBe('Revoke ci? Scripts using it stop working immediately.');
  });

  it('the creation dialog says the key is shown once, with the key and a Copy, and has no em dash', () => {
    const out = html(<NewKeyDialog value="lf_secret_value" onClose={() => undefined} />);
    expect(out).toContain('it will not be shown again');
    expect(out).toContain('lf_secret_value');
    expect(out).toContain('aria-label="Copy API key"');
    expect(out).toContain('>Done<');
    expect(out).not.toContain('—');
  });
});
