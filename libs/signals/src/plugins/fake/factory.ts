// fake/factory.ts — the fake source factory (20260906-204144-data-source-sdk, research R9,
// rebased onto pluggable-core US4's SourcePluginFactory port). No credential at all: the
// only stored value is an optional seed. Registration in the default factory list is
// unconditional and harmless — the only gate that matters is whether the `fake`
// INTEGRATION ADAPTER exists to let a connection be configured in the first place, and
// that stays dev-only (`IntegrationsService`, `LANDFALL_FAKE_SOURCE=1`).
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import type { FactoryDeps, SourcePluginFactory } from '../factory';
import { FakeSourcePlugin, type FakePluginConfig } from './fake.plugin';

export const fakeCredentialSchema = z
  .object({
    seed: z.union([z.string(), z.number()]).optional(),
  })
  .passthrough();

export class FakeSourceFactory implements SourcePluginFactory<FakePluginConfig> {
  readonly sourceId = 'fake';
  readonly integrationId = 'fake';
  readonly proxyKey = 'fake';
  readonly credentialSchema = fakeCredentialSchema;

  create(pluginConfig: FakePluginConfig): SourcePlugin {
    return new FakeSourcePlugin(pluginConfig);
  }

  buildFrom(config: Record<string, unknown>, secrets: Record<string, string>, _deps: FactoryDeps): SourcePlugin {
    const merged = { ...config, ...secrets };
    const raw = merged.seed;
    const seed: string | number | undefined =
      typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? raw : undefined;
    return this.create(seed ? { seed } : {});
  }
}
