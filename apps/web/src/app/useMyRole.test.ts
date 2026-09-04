import { roleLabel, ADMIN_ROLES } from './useMyRole';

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
