// MembersPanel.mount.test.tsx: the stateful parts of the Members section, mounted onto the minimal
// host in `testing/hostNode` (no jsdom). MembersPanel.test.tsx covers what the panel shows; these
// cover an expired invitation's "Invite again" (opens the invite panel with that address and role
// filled in) and the address check before a send. The API and the drawer are mocked: a Radix
// drawer needs a real DOM, and the stand-in renders its body and footer while `open`.
import React, { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('@landfall/warroom-ui', () => {
  const actual = jest.requireActual<typeof import('@landfall/warroom-ui')>('@landfall/warroom-ui');
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    Drawer: (p: { open: boolean; title: string; footer?: React.ReactNode; children?: React.ReactNode }) =>
      p.open ? R.createElement('div', { 'data-testid': 'drawer', 'data-title': p.title }, p.children, p.footer) : null,
  };
});
jest.mock('../api', () => ({
  ...jest.requireActual<typeof import('../api')>('../api'),
  listMembers: jest.fn(),
  listInvitations: jest.fn(),
  sendInvitation: jest.fn(),
  revokeInvitation: jest.fn(),
}));
jest.mock('../features/contact/useContactStatus', () => ({ useContactStatus: () => new Map() }));

import * as api from '../api';
import { buttonByText, byTag, byTestId, click, installHostGlobals, mountOn, settle, unmount, type HostNode, type Mounted } from '../testing/hostNode';
import { MembersPanel } from './MembersPanel';
import { INVITE_EMAIL_ERROR } from './membersModel';

const mocked = <T extends (...a: never[]) => unknown>(f: T): jest.MockedFunction<T> => f as unknown as jest.MockedFunction<T>;

beforeAll(() => {
  installHostGlobals();
  const w = (globalThis as unknown as { window: Record<string, unknown> }).window;
  w.addEventListener ??= () => undefined;
  w.removeEventListener ??= () => undefined;
});

let mounted: Mounted | null = null;
afterEach(async () => {
  await unmount(mounted);
  mounted = null;
  jest.clearAllMocks();
});

const withClient = (el: React.ReactElement): React.ReactElement => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{el}</QueryClientProvider>
);
const menuTrigger = (c: HostNode, label: string): HostNode | null =>
  byTag(c, 'button').find((b) => b.getAttribute('aria-haspopup') === 'menu' && b.getAttribute('aria-label') === label) ?? null;
const menuItem = (c: HostNode, text: string): HostNode | null =>
  c.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem').find((n) => n.textContent.trim() === text) ?? null;
const emailInput = (c: HostNode): HostNode | undefined => byTag(c, 'input').find((i) => i.getAttribute('type') === 'email');
/** The value of the chosen option: the test host keeps a select's choice on its options, not on the select. */
const chosenRole = (c: HostNode): string | undefined => byTag(c, 'select')[0]?.options.find((o) => o.selected)?.value;
async function type(node: HostNode | undefined, value: string): Promise<void> {
  if (!node) throw new Error('nothing to type into');
  await act(async () => {
    (node.reactProps()['onChange'] as (e: unknown) => void)({ target: { value } });
  });
  await settle();
}

function seed(): void {
  mocked(api.listMembers).mockResolvedValue([{ userId: 'u1', displayName: 'Ada Example', role: 'owner' }] as never);
  mocked(api.listInvitations).mockResolvedValue([
    { id: 'i1', email: 'late@example.com', role: 'viewer', status: 'expired', expiresAt: '2026-10-01T00:00:00.000Z' },
    { id: 'i2', email: 'waiting@example.com', role: 'admin', status: 'pending', expiresAt: '2026-11-01T00:00:00.000Z' },
  ] as never);
}

describe('Invite again', () => {
  it('opens the invite panel with the expired invitation\'s address and role, and sends a fresh invitation', async () => {
    seed();
    mocked(api.sendInvitation).mockResolvedValue({ id: 'i3', email: 'late@example.com', role: 'viewer', status: 'pending', expiresAt: '2026-11-08T00:00:00.000Z' } as never);
    mounted = await mountOn(withClient(<MembersPanel slug="acme" />));
    const c = mounted.container;
    expect(byTestId(c, 'drawer')).toBeNull();
    await click(menuTrigger(c, 'Actions for late@example.com'));
    await click(menuItem(c, 'Invite again'));
    expect(byTestId(c, 'drawer')?.getAttribute('data-title')).toBe('Invite people');
    expect(emailInput(c)?.value).toBe('late@example.com');
    expect(chosenRole(c)).toBe('viewer');
    await click(buttonByText(c, 'Send invitation'));
    expect(api.sendInvitation).toHaveBeenCalledWith('acme', 'late@example.com', 'viewer');
    expect(byTestId(c, 'drawer')).toBeNull();
  });

  it('a pending invitation offers Revoke, not Invite again', async () => {
    seed();
    mounted = await mountOn(withClient(<MembersPanel slug="acme" />));
    const c = mounted.container;
    await click(menuTrigger(c, 'Actions for waiting@example.com'));
    expect(menuItem(c, 'Revoke invitation')).not.toBeNull();
    expect(menuItem(c, 'Invite again')).toBeNull();
  });

  it('is not offered while the tour gate holds inviting back', async () => {
    seed();
    mounted = await mountOn(withClient(<MembersPanel slug="acme" inviteGate={{ tourHref: '/room', canSkip: true, skipping: false, onSkip: () => undefined }} />));
    expect(menuTrigger(mounted.container, 'Actions for late@example.com')).toBeNull();
  });
});

describe('the address check', () => {
  it('does not send an address that cannot be one, says so at the field, and clears the message when it is edited', async () => {
    seed();
    mounted = await mountOn(withClient(<MembersPanel slug="acme" initialInviteOpen />));
    const c = mounted.container;
    await type(emailInput(c), 'teammate@company');
    await click(buttonByText(c, 'Send invitation'));
    expect(api.sendInvitation).not.toHaveBeenCalled();
    expect(byTestId(c, 'drawer')?.textContent).toContain(INVITE_EMAIL_ERROR);
    await type(emailInput(c), 'teammate@company.com');
    expect(byTestId(c, 'drawer')?.textContent).not.toContain(INVITE_EMAIL_ERROR);
  });

  it('sends a good address', async () => {
    seed();
    mocked(api.sendInvitation).mockResolvedValue({ id: 'i9', email: 'teammate@company.com', role: 'responder', status: 'pending', expiresAt: '2026-11-08T00:00:00.000Z' } as never);
    mounted = await mountOn(withClient(<MembersPanel slug="acme" initialInviteOpen />));
    const c = mounted.container;
    await type(emailInput(c), ' teammate@company.com ');
    await click(buttonByText(c, 'Send invitation'));
    expect(api.sendInvitation).toHaveBeenCalledWith('acme', 'teammate@company.com', 'responder');
  });
});
