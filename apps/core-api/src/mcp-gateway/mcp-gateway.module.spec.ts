// mcp-gateway.module.spec.ts — safe-default gate (T025). The remote MCP gateway
// is a new internet-facing surface, so it MUST be unmounted unless explicitly
// enabled: register() contributes no controller/providers when
// MCP_GATEWAY_ENABLED is not 'true', and the full read-only surface when it is.
import { McpGatewayModule } from './mcp-gateway.module';

describe('McpGatewayModule.register — config-gated mounting', () => {
  const original = process.env.MCP_GATEWAY_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.MCP_GATEWAY_ENABLED;
    else process.env.MCP_GATEWAY_ENABLED = original;
  });

  it('mounts NOTHING when MCP_GATEWAY_ENABLED is unset (safe default)', () => {
    delete process.env.MCP_GATEWAY_ENABLED;
    const mod = McpGatewayModule.register();
    expect(mod.controllers ?? []).toHaveLength(0);
    expect(mod.providers ?? []).toHaveLength(0);
    expect(mod.imports ?? []).toHaveLength(0);
  });

  it('mounts NOTHING when MCP_GATEWAY_ENABLED is "false"', () => {
    process.env.MCP_GATEWAY_ENABLED = 'false';
    const mod = McpGatewayModule.register();
    expect(mod.controllers ?? []).toHaveLength(0);
    expect(mod.providers ?? []).toHaveLength(0);
  });

  it('mounts the controller + providers only when MCP_GATEWAY_ENABLED is "true"', () => {
    process.env.MCP_GATEWAY_ENABLED = 'true';
    const mod = McpGatewayModule.register();
    expect(mod.controllers ?? []).toHaveLength(1);
    expect((mod.providers ?? []).length).toBeGreaterThanOrEqual(2);
    expect((mod.imports ?? []).length).toBeGreaterThanOrEqual(1);
  });
});
