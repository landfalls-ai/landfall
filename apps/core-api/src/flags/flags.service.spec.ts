// flags.service.spec.ts — FlagsService over the builtin OpenFeature provider
// (pluggable-core T117, research R23): plan flags are per tenant, the env
// fallback matches validatedFlag()'s semantics, an unknown flag is the default.
import { validatedFlag } from '@landfall/config';
import { OpenFeature } from '@openfeature/server-sdk';
import { BuiltinFlagProvider } from './builtin-flag-provider';
import { FlagsService } from './flags.service';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('FlagsService (builtin provider)', () => {
  const originalEnv = process.env;
  let flags: FlagsService;

  beforeAll(async () => {
    await OpenFeature.setProviderAndWait(new BuiltinFlagProvider());
    flags = new FlagsService();
  });

  afterAll(async () => {
    await OpenFeature.clearProviders();
  });

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('a flag set on one tenant plan is true there and false for another tenant', async () => {
    const planA = { featureFlags: ['sso'] };
    const planB = { featureFlags: [] as string[] };
    expect(await flags.isEnabled('sso', { tenantId: TENANT_A, plan: planA })).toBe(true);
    expect(await flags.isEnabled('sso', { tenantId: TENANT_B, plan: planB })).toBe(false);
  });

  it('accepts the object-of-booleans plan shape the Plan row stores', async () => {
    expect(await flags.isEnabled('sso', { tenantId: TENANT_A, plan: { featureFlags: { sso: true, scim: false } } })).toBe(true);
    expect(await flags.isEnabled('scim', { tenantId: TENANT_A, plan: { featureFlags: { sso: true, scim: false } } })).toBe(false);
  });

  it('env boolean fallback matches validatedFlag() for a schema flag key', async () => {
    delete process.env.MCP_GATEWAY_ENABLED;
    expect(await flags.isEnabled('MCP_GATEWAY_ENABLED', { tenantId: TENANT_A })).toBe(validatedFlag('MCP_GATEWAY_ENABLED'));
    expect(await flags.isEnabled('MCP_GATEWAY_ENABLED', { tenantId: TENANT_A })).toBe(false);

    process.env.MCP_GATEWAY_ENABLED = 'true';
    expect(await flags.isEnabled('MCP_GATEWAY_ENABLED', { tenantId: TENANT_A })).toBe(validatedFlag('MCP_GATEWAY_ENABLED'));
    expect(await flags.isEnabled('MCP_GATEWAY_ENABLED', { tenantId: TENANT_A })).toBe(true);

    // The exact string 'true' only, exactly like validatedFlag.
    process.env.MCP_GATEWAY_ENABLED = 'TRUE';
    expect(await flags.isEnabled('MCP_GATEWAY_ENABLED', { tenantId: TENANT_A })).toBe(false);
    process.env.MCP_GATEWAY_ENABLED = '1';
    expect(await flags.isEnabled('MCP_GATEWAY_ENABLED', { tenantId: TENANT_A })).toBe(false);
  });

  it('a plan flag wins over an unset env key of the same name', async () => {
    delete process.env.MCP_GATEWAY_ENABLED;
    expect(await flags.isEnabled('MCP_GATEWAY_ENABLED', { tenantId: TENANT_A, plan: { featureFlags: ['MCP_GATEWAY_ENABLED'] } })).toBe(true);
  });

  it('an unknown flag resolves to the caller default', async () => {
    expect(await flags.isEnabled('no-such-flag', { tenantId: TENANT_A, plan: { featureFlags: ['sso'] } })).toBe(false);
    expect(await flags.isEnabled('no-such-flag', { tenantId: TENANT_A, plan: { featureFlags: ['sso'] } }, true)).toBe(true);
  });

  it('the provider reports the reason for each source', async () => {
    const provider = new BuiltinFlagProvider();
    expect((await provider.resolveBooleanEvaluation('sso', false, { targetingKey: TENANT_A, plan: { featureFlags: ['sso'] } })).reason).toBe('TARGETING_MATCH');
    expect((await provider.resolveBooleanEvaluation('MCP_GATEWAY_ENABLED', true, { targetingKey: TENANT_A })).reason).toBe('STATIC');
    expect((await provider.resolveBooleanEvaluation('nope', true, { targetingKey: TENANT_A })).reason).toBe('DEFAULT');
    expect((await provider.resolveStringEvaluation('nope', 'x')).value).toBe('x');
  });
});
