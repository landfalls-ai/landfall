import { validatedFlag } from '../src/validate-flag';

describe('validatedFlag — hardening pass (issue #166)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('returns false when the flag is unset (schema default)', () => {
    delete process.env.MCP_GATEWAY_ENABLED;
    expect(validatedFlag('MCP_GATEWAY_ENABLED')).toBe(false);
  });

  it("returns true only for the exact string 'true'", () => {
    process.env.MCP_GATEWAY_ENABLED = 'true';
    expect(validatedFlag('MCP_GATEWAY_ENABLED')).toBe(true);

    process.env.MCP_GATEWAY_ENABLED = 'TRUE';
    expect(validatedFlag('MCP_GATEWAY_ENABLED')).toBe(false);

    process.env.MCP_GATEWAY_ENABLED = '1';
    expect(validatedFlag('MCP_GATEWAY_ENABLED')).toBe(false);
  });

  it('reflects a process.env mutation on the next call — not memoized', () => {
    process.env.SELFMON_ENABLED = 'true';
    expect(validatedFlag('SELFMON_ENABLED')).toBe(true);

    process.env.SELFMON_ENABLED = 'false';
    expect(validatedFlag('SELFMON_ENABLED')).toBe(false);
  });

  it('works for all three feature-flag keys this hardening pass touches', () => {
    process.env.MCP_GATEWAY_ENABLED = 'true';
    process.env.SELFMON_ENABLED = 'true';
    process.env.TENANT_IDP_ENABLED = 'true';

    expect(validatedFlag('MCP_GATEWAY_ENABLED')).toBe(true);
    expect(validatedFlag('SELFMON_ENABLED')).toBe(true);
    expect(validatedFlag('TENANT_IDP_ENABLED')).toBe(true);
  });

  it('throws with the schema-validation error shape when an unrelated required value is malformed', () => {
    process.env.OTEL_TRACES_EXPORTER = 'not-a-real-exporter';
    expect(() => validatedFlag('MCP_GATEWAY_ENABLED')).toThrow(/OTEL_TRACES_EXPORTER/);
  });
});
