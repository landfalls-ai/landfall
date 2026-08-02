// secrets-backend.port.spec.ts — unit spec for secretRef() (feature 041, T019):
// tenant-scoped naming, the SC-004 tenant-boundary property, and the
// non-UUID-tenant-id guard shared with withTenant/assertTenantId.
import { secretRef, assertConnectionId, DEFAULT_CONNECTION_ID } from './secrets-backend.port';

const TENANT_A = '11111111-1111-1111-1111-111111111111';
const TENANT_B = '22222222-2222-2222-2222-222222222222';

describe('secretRef', () => {
  it('embeds the tenant id and integration id in the name', () => {
    expect(secretRef(TENANT_A, 'slack')).toBe(`landfall/tenants/${TENANT_A}/integrations/slack`);
  });

  it('honors a custom prefix', () => {
    expect(secretRef(TENANT_A, 'slack', DEFAULT_CONNECTION_ID, 'custom/prefix')).toBe(
      `custom/prefix/${TENANT_A}/integrations/slack`,
    );
  });

  it('two different tenants never produce the same name for the same integration (SC-004)', () => {
    expect(secretRef(TENANT_A, 'slack')).not.toBe(secretRef(TENANT_B, 'slack'));
  });

  it('rejects a non-UUID tenant id — a malformed id must never reach the secret manager', () => {
    expect(() => secretRef('not-a-uuid', 'slack')).toThrow();
    expect(() => secretRef('acme-inc', 'slack')).toThrow();
  });
});

// ---- feature 046 (FR-021/FR-025): the connection discriminator ----

describe('secretRef with connections', () => {
  it("the reserved 'default' connection yields the EXACT legacy path — this is what stops migration 0022 orphaning every existing secret (FR-025/SC-012)", () => {
    const legacy = `landfall/tenants/${TENANT_A}/integrations/datadog`;
    expect(secretRef(TENANT_A, 'datadog')).toBe(legacy);
    expect(secretRef(TENANT_A, 'datadog', DEFAULT_CONNECTION_ID)).toBe(legacy);
  });

  it('two connections of the same provider get distinct names, so two AWS accounts cannot overwrite each other (FR-021)', () => {
    const production = secretRef(TENANT_A, 'aws', 'production');
    const staging = secretRef(TENANT_A, 'aws', 'staging');
    expect(production).toBe(`landfall/tenants/${TENANT_A}/integrations/aws/production`);
    expect(production).not.toBe(staging);
    expect(production).not.toBe(secretRef(TENANT_A, 'aws'));
  });

  it('the tenant boundary still holds per connection', () => {
    expect(secretRef(TENANT_A, 'aws', 'production')).not.toBe(secretRef(TENANT_B, 'aws', 'production'));
  });

  it('rejects a connection id that could escape its path segment', () => {
    for (const bad of ['../other', 'a/b', '', 'x'.repeat(65), 'has space', 'we!rd']) {
      expect(() => secretRef(TENANT_A, 'aws', bad)).toThrow();
      expect(() => assertConnectionId(bad)).toThrow();
    }
  });

  it('accepts the ids an administrator would plausibly use', () => {
    for (const good of ['production', 'staging-2', 'acct_111122223333', DEFAULT_CONNECTION_ID]) {
      expect(() => assertConnectionId(good)).not.toThrow();
    }
  });
});
