// The hook's data modules reach the Vite-only API client (`import.meta`),
// which Jest cannot compile; only the pure helpers are under test here.
jest.mock('@landfall/warroom-ui/src/api/me', () => ({ getMyOrganizations: jest.fn(), ADMIN_ROLES: new Set(['owner', 'admin']) }));
jest.mock('./useCurrentUser', () => ({ useCurrentUser: jest.fn() }));
import { roleLabel, ADMIN_ROLES, isViewerRole, readOnlyFor } from './useMyRole';

describe('useMyRole helpers (feature 20260904-091743)', () => {
  it('owner and admin are the admin roles; nothing else is', () => {
    expect([...ADMIN_ROLES].sort()).toEqual(['admin', 'owner']);
    for (const r of ['billing_admin', 'responder', 'viewer', '', 'member']) expect(ADMIN_ROLES.has(r)).toBe(false);
  });

  it('labels the seeded role keys and calls a role-less membership Member', () => {
    expect(roleLabel('owner')).toBe('Owner');
    expect(roleLabel('admin')).toBe('Admin');
    expect(roleLabel('billing_admin')).toBe('Billing admin');
    expect(roleLabel('responder')).toBe('Responder');
    expect(roleLabel('viewer')).toBe('Viewer');
    expect(roleLabel(null)).toBe('Member');
    expect(roleLabel('something-new')).toBe('Member');
  });
});

// landfalls-ai/landfall#2408: the server refuses every write from a `viewer`, so the pages hide what writes.
describe('read-only role helpers', () => {
  it('only the viewer role is a viewer: a membership with no role is a member', () => {
    expect(isViewerRole('viewer')).toBe(true);
    for (const r of ['owner', 'admin', 'billing_admin', 'responder', 'member', '', null, undefined]) expect(isViewerRole(r)).toBe(false);
  });

  it('is read only for a viewer, and for anyone whose role is not yet known', () => {
    expect(readOnlyFor('viewer', true)).toBe(true);
    expect(readOnlyFor(null, false)).toBe(true);
    expect(readOnlyFor('responder', false)).toBe(true);
  });

  it('is writable for every other role once the answer is known, including no role at all', () => {
    for (const r of ['owner', 'admin', 'billing_admin', 'responder', null]) expect(readOnlyFor(r, true)).toBe(false);
  });
});
