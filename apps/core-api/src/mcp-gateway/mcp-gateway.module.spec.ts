// mcp-gateway.module.spec.ts — THE KILL SWITCH (feature 042, T016; FR-039,
// SC-017).
//
// This is a public, internet-facing, self-registration-accepting surface, so
// "off" must mean the routes DO NOT EXIST rather than that they answer 403. The
// difference matters operationally: an operator switching this off during an
// incident needs the endpoint to stop being an endpoint, and US5 verifies that
// by observing a 404 against live.
//
// It is also the exact mechanism by which feature 030 shipped nothing — merged,
// default-off, never enabled, indistinguishable from unbuilt. Keeping the gate
// is right; keeping it *and* never turning it on is what 042 exists to correct.
import { McpGatewayModule } from './mcp-gateway.module';

describe('McpGatewayModule.register — the kill switch', () => {
  const original = process.env.MCP_GATEWAY_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.MCP_GATEWAY_ENABLED;
    else process.env.MCP_GATEWAY_ENABLED = original;
  });

  it('mounts NOTHING when MCP_GATEWAY_ENABLED is unset (the safe default)', () => {
    delete process.env.MCP_GATEWAY_ENABLED;
    const mod = McpGatewayModule.register();
    expect(mod.controllers ?? []).toHaveLength(0);
    expect(mod.providers ?? []).toHaveLength(0);
    expect(mod.imports ?? []).toHaveLength(0);
  });

  it.each(['false', 'FALSE', '1', 'yes', ''])(
    'mounts NOTHING when MCP_GATEWAY_ENABLED is %p — only the exact string "true" enables it',
    (value) => {
      process.env.MCP_GATEWAY_ENABLED = value;
      const mod = McpGatewayModule.register();
      expect(mod.controllers ?? []).toHaveLength(0);
      expect(mod.providers ?? []).toHaveLength(0);
      expect(mod.imports ?? []).toHaveLength(0);
    },
  );

  it('mounts the connector and the connected-assistants surface when it is "true"', () => {
    process.env.MCP_GATEWAY_ENABLED = 'true';
    const mod = McpGatewayModule.register();
    const controllers = (mod.controllers ?? []).map((c) => (c as { name: string }).name);
    expect(controllers).toEqual(['McpGatewayController', 'McpAssistantsController']);
    // The OAuth provider, the clients store, the token service, the reader, the
    // gateway service, the sweep, and the session guard.
    expect((mod.providers ?? []).length).toBeGreaterThanOrEqual(7);
    expect((mod.imports ?? []).length).toBeGreaterThanOrEqual(3);
  });
});
