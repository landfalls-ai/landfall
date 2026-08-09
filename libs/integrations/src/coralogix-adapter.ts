// coralogix-adapter.ts — Coralogix integration (feature 018g). API investigation
// (Coralogix Developer Portal, 2026-07): management APIs authenticate with
// `Authorization: Bearer <API_KEY>` against the region host `https://api.<domain>`;
// the region domain is the one the team logs in with (eu1=coralogix.com, eu2, us1=
// coralogix.us, us2, ap1, ap2=coralogixsg.com, …). Validation uses a read-only GET
// `/mgmt/openapi/latest/v2/actions` ("List Actions" — returns all actions for the
// team) — 200 = key valid, 401/403 = invalid. Corrected 2026-08-09: the originally
// recorded path `/actions/actions/v2` 404s against the real API; verified against
// a real Coralogix account before landing this fix. Keys are user-supplied at
// runtime; injected fetch for tests.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

// Region → api host domain. Values are the documented regional Coralogix domains.
const DOMAINS = ['coralogix.com', 'eu2.coralogix.com', 'coralogix.us', 'cx498.coralogix.com', 'coralogix.in', 'coralogixsg.com', 'ap3.coralogix.com'];

export class CoralogixIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'coralogix';
  readonly name = 'Coralogix';
  readonly capabilities = ['telemetry'] as const;
  readonly docsPath = 'integrations/coralogix';
  readonly configSchema = {
    fields: [
      { key: 'apiKey', label: 'API key', type: 'secret' as const, required: true, help: 'Coralogix API key (sent as Authorization: Bearer)' },
      { key: 'domain', label: 'Region domain', type: 'select' as const, required: true, options: DOMAINS, help: 'The domain your team logs in with (determines the API host)' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const apiKey = String(config.apiKey ?? '');
    const domain = String(config.domain ?? '');
    if (!apiKey) return { ok: false, status: 'failed', detail: 'apiKey required' };
    if (!DOMAINS.includes(domain)) return { ok: false, status: 'failed', detail: 'domain required (select your Coralogix region)' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`https://api.${domain}/mgmt/openapi/latest/v2/actions`, { headers: { Authorization: `Bearer ${apiKey}` } });
      if (r.status === 401 || r.status === 403) return { ok: false, status: 'failed', detail: 'Coralogix: API key rejected (401/403)' };
      if (!r.ok) return { ok: false, status: 'failed', detail: `Coralogix HTTP ${r.status}` };
      return { ok: true, status: 'connected', detail: `Coralogix API key valid (${domain})` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
