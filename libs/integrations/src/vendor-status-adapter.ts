// vendor-status-adapter.ts — specs/20260825-vendor-status-watch (senior design review S2).
//
// A plugin reaches a tenant only through a registered `IntegrationAdapter` (the marketplace
// catalog's whole gate — `SourceInstallService.assertSource` 404s an unregistered id). Without
// this, `vendor-status` would have no docsPath, no marketplace catalog entry, and no `verify()`,
// even though the source is default-installed and gated by its own `vendor-status-watch` flag
// (research.md R3/R5) rather than by marketplace install state.
//
// No credential to check (status feeds are public) — `verify()` is unconditionally connected,
// the same posture `FakeSourceIntegrationAdapter` takes for the dev-only fake source.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export class VendorStatusIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'vendor-status';
  readonly name = 'Vendor Status Watch';
  readonly capabilities = ['telemetry'] as const;
  readonly configSchema = { fields: [] };
  readonly docsPath = 'integrations/vendor-status';

  async verify(_config: IntegrationConfigValues, _ctx: VerifyContext): Promise<HealthResult> {
    return { ok: true, status: 'connected', detail: 'Vendor status feeds are public — no credential to verify.' };
  }
}
