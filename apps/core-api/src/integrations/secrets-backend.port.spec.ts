// secrets-backend.port.spec.ts — unit spec for secretRef() (feature 041, T019):
// tenant-scoped naming, the SC-004 tenant-boundary property, and the
// non-UUID-tenant-id guard shared with withTenant/assertTenantId.
import { secretRef } from './secrets-backend.port';

const TENANT_A = '11111111-1111-1111-1111-111111111111';
const TENANT_B = '22222222-2222-2222-2222-222222222222';

describe('secretRef', () => {
  it('embeds the tenant id and integration id in the name', () => {
    expect(secretRef(TENANT_A, 'slack')).toBe(`landfall/tenants/${TENANT_A}/integrations/slack`);
  });

  it('honors a custom prefix', () => {
    expect(secretRef(TENANT_A, 'slack', 'custom/prefix')).toBe(`custom/prefix/${TENANT_A}/integrations/slack`);
  });

  it('two different tenants never produce the same name for the same integration (SC-004)', () => {
    expect(secretRef(TENANT_A, 'slack')).not.toBe(secretRef(TENANT_B, 'slack'));
  });

  it('rejects a non-UUID tenant id — a malformed id must never reach the secret manager', () => {
    expect(() => secretRef('not-a-uuid', 'slack')).toThrow();
    expect(() => secretRef('acme-inc', 'slack')).toThrow();
  });
});
