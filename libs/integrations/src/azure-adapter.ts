// azure-adapter.ts — Azure (Microsoft Entra ID) integration (feature 018h). API
// investigation (Microsoft identity platform docs, 2026-07): app/service-principal
// access uses the OAuth2 client-credentials flow —
//   POST https://login.microsoftonline.com/<tenantId>/oauth2/v2.0/token
//   grant_type=client_credentials & client_id & client_secret &
//   scope=https://management.azure.com/.default
// then the returned Bearer token calls ARM. verify() runs the token exchange and a
// read-only probe GET https://management.azure.com/subscriptions?api-version=2020-01-01
// (200 = the service principal has ARM access). This is the two-legged (app-only)
// flow: no user is present, permissions are granted to the app by an admin. Creds are
// user-supplied at runtime; injected fetch for tests (no real call in the gate).
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

const LOGIN_HOST = 'https://login.microsoftonline.com';
const ARM_HOST = 'https://management.azure.com';
const ARM_SCOPE = 'https://management.azure.com/.default';

export class AzureIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'azure';
  readonly name = 'Microsoft Azure';
  // epic #275 (story #278): flipped to include 'telemetry' alongside the read-only
  // AzureMonitorPlugin/AzureMonitorSourceFactory landing in the same change
  // (libs/signals/src/plugins/azure-monitor/) — research.md R6. That factory mints its OWN
  // ARM-scoped token independently of this adapter's verify() probe; the two tokens/scopes
  // are the same audience here (both ARM), unlike GCP's adapter/factory pair (see
  // gcp-adapter.ts's SCOPE comment).
  readonly capabilities = ['telemetry', 'cloud'] as const;
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Azure.tsx.
  readonly docsPath = 'integrations/azure';
  readonly configSchema = {
    fields: [
      { key: 'tenantId', label: 'Directory (tenant) ID', type: 'text' as const, required: true, help: 'Entra ID tenant GUID' },
      { key: 'clientId', label: 'Application (client) ID', type: 'text' as const, required: true, help: 'App registration / service principal client ID' },
      { key: 'clientSecret', label: 'Client secret', type: 'secret' as const, required: true, help: 'A client secret for the app registration' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const tenantId = String(config.tenantId ?? '');
    const clientId = String(config.clientId ?? '');
    const clientSecret = String(config.clientSecret ?? '');
    if (!tenantId || !clientId || !clientSecret) return { ok: false, status: 'failed', detail: 'tenantId, clientId and clientSecret are required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      // Leg 1 — app-only token exchange.
      const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret, scope: ARM_SCOPE });
      const tokRes = await f(`${LOGIN_HOST}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString(),
      });
      if (!tokRes.ok) {
        const err = (await tokRes.json().catch(() => ({}))) as { error_description?: string; error?: string };
        return { ok: false, status: 'failed', detail: `Azure token exchange HTTP ${tokRes.status}: ${err.error_description ?? err.error ?? 'rejected'}` };
      }
      const tok = (await tokRes.json()) as { access_token?: string };
      if (!tok.access_token) return { ok: false, status: 'failed', detail: 'Azure: no access_token returned' };
      // Leg 2 — read-only ARM probe proving the SP has management access.
      const probe = await f(`${ARM_HOST}/subscriptions?api-version=2020-01-01`, { headers: { Authorization: `Bearer ${tok.access_token}` } });
      if (probe.status === 401 || probe.status === 403) return { ok: false, status: 'failed', detail: 'Azure: token has no ARM access (401/403) — check role assignment' };
      if (!probe.ok) return { ok: false, status: 'failed', detail: `Azure ARM probe HTTP ${probe.status}` };
      return { ok: true, status: 'connected', detail: 'Azure service principal authenticated (ARM access confirmed)' };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
