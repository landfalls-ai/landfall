// mcp-gateway-config.spec.ts — the startup guard on the credential family
// (feature 042, T006; contracts/oauth.md §5/§9).
//
// This check is enforcement, not validation hygiene. The connector accepts
// SELF-REGISTERED clients on a public endpoint; if its credential could be
// confused with a platform session, one consent tap on an application anyone
// could have registered would yield full API access. Two independent mechanisms
// keep the families apart — a distinct KEY and a distinct AUDIENCE — and an
// operator pasting the same secret into both variables silently removes one of
// them. Failing the boot is the only safe response, so both failure modes are
// tested.
import { AppConfigService } from '@landfall/config';
import type { ConfigService } from '@nestjs/config';

function configWith(env: Record<string, string | undefined>): AppConfigService {
  const fake = {
    get: (key: string) => env[key],
  } as unknown as ConfigService<never, true>;
  return new AppConfigService(fake as never);
}

const BASE = {
  MCP_GATEWAY_ENABLED: 'true',
  AUTH_SESSION_SECRET: 'session-secret-session-secret-32b',
};

describe('assertMcpGatewayConfig', () => {
  it('THROWS when the gateway is enabled and MCP_TOKEN_SECRET is absent', () => {
    const config = configWith({ ...BASE, MCP_TOKEN_SECRET: undefined });
    expect(() => config.assertMcpGatewayConfig()).toThrow(/requires MCP_TOKEN_SECRET/);
  });

  it('THROWS when MCP_TOKEN_SECRET is blank', () => {
    const config = configWith({ ...BASE, MCP_TOKEN_SECRET: '   ' });
    expect(() => config.assertMcpGatewayConfig()).toThrow(/requires MCP_TOKEN_SECRET/);
  });

  it('THROWS when MCP_TOKEN_SECRET equals AUTH_SESSION_SECRET — the silent key mix-up', () => {
    const config = configWith({ ...BASE, MCP_TOKEN_SECRET: BASE.AUTH_SESSION_SECRET });
    expect(() => config.assertMcpGatewayConfig()).toThrow(/must differ from AUTH_SESSION_SECRET/);
  });

  it('passes when the two secrets are distinct', () => {
    const config = configWith({ ...BASE, MCP_TOKEN_SECRET: 'mcp-secret-mcp-secret-mcp-secret' });
    expect(() => config.assertMcpGatewayConfig()).not.toThrow();
  });

  it('is inert when the gateway is disabled — an unconfigured secret is fine while it is off', () => {
    const config = configWith({
      MCP_GATEWAY_ENABLED: 'false',
      AUTH_SESSION_SECRET: BASE.AUTH_SESSION_SECRET,
      MCP_TOKEN_SECRET: undefined,
    });
    expect(() => config.assertMcpGatewayConfig()).not.toThrow();
  });
});
