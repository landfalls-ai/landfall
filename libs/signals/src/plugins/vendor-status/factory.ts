// factory.ts — specs/20260825-vendor-status-watch. No credential at all: status feeds are
// public (research.md R3), the same shape `FakeSourceFactory` established for "a source with no
// real credential" — `credentialSchema` is essentially empty, and `buildFrom` ignores secrets.
// Registered UNCONDITIONALLY in the default factory list (harmless when no tenant has a
// connection, per the fake source's own precedent comment: "the only gate that matters is
// whether a connection exists").
import { z } from 'zod';
import type { SourcePlugin } from '../plugin';
import { SourceConfigError, type FactoryDeps, type SourcePluginFactory } from '../factory';
import { VendorStatusSourcePlugin, type VendorStatusPluginConfig } from './vendor-status.plugin';

export const vendorStatusCredentialSchema = z.object({}).passthrough();

export class VendorStatusSourceFactory implements SourcePluginFactory<VendorStatusPluginConfig> {
  readonly sourceId = 'vendor-status';
  readonly integrationId = 'vendor-status';
  readonly proxyKey = 'vendor-status';
  readonly credentialSchema = vendorStatusCredentialSchema;
  // research.md R5, senior design review S3: checked generically by the resolver via
  // `factory.entitlementFlag`, never a `source === 'vendor-status'` branch there.
  readonly entitlementFlag = 'vendor-status-watch';

  create(pluginConfig: VendorStatusPluginConfig): SourcePlugin {
    return new VendorStatusSourcePlugin(pluginConfig);
  }

  buildFrom(_config: Record<string, unknown>, _secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin {
    if (!deps.vendorStatusStore) {
      // S1: this is the first plugin whose dependency is a Postgres read port rather than a
      // vendor credential — the refusal shape is identical to every other factory's missing
      // dependency (e.g. `githubAppAuth` absent), just naming a different field.
      throw new SourceConfigError('invalid-config', 'vendor-status: no store dependency wired');
    }
    return this.create({ store: deps.vendorStatusStore });
  }
}
