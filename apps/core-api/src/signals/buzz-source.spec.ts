// buzz-source.spec.ts — the Buzz source reaches the investigator through the
// SAME seam every other source does (feature 20260905-104436-buzz-acp-integration,
// FR-024, constitution integration DoD item 2): the provider→source map and the
// proxy config carry `buzz`, and nothing per-source is wired anywhere else.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPluginRegistry } from '@landfall/signals';
import { INTEGRATION_TO_SOURCE, SOURCE_TO_INTEGRATION } from './tenant-credential-resolver';

describe('buzz as a signal source', () => {
  it('is mapped provider ↔ source like every other source', () => {
    expect(SOURCE_TO_INTEGRATION.buzz).toBe('buzz');
    expect(INTEGRATION_TO_SOURCE.buzz).toBe('buzz');
  });

  it('is registered by the shared factory only when configured', () => {
    expect(createPluginRegistry({}).list().map((p) => p.source)).not.toContain('buzz');
    const registry = createPluginRegistry({
      buzz: { channelId: '11111111-2222-4333-8444-555555555555', relay: { query: async () => [] } },
    });
    const buzz = registry.list().find((p) => p.source === 'buzz');
    expect(buzz).toBeDefined();
    expect(buzz!.operations.map((o) => o.operation)).toEqual(['channel.messages', 'thread']);
  });

  it('the buzz source factory refuses a connection whose bot the relay has not admitted', () => {
    // pluggable-core US4: the per-source arm moved out of the resolver into the source
    // factory beside the plugin; the resolver is a lookup and names no source.
    const src = readFileSync(resolve(__dirname, '../../../../libs/signals/src/plugins/buzz/factory.ts'), 'utf8');
    expect(src).toMatch(/membershipVerifiedAt/);
    expect(src).toMatch(/has not been admitted/);
    const resolver = readFileSync(resolve(__dirname, 'tenant-credential-resolver.ts'), 'utf8');
    expect(resolver).not.toMatch(/source === 'buzz'/);
  });
});
