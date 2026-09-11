// cortex-xdr-adapter.ts — Palo Alto Cortex XDR integration
// (641-cortex-xdr-integration, epic #641, issue #646). Verify = POST
// {apiBase}/public_api/v1/incidents/get_incidents/ with `Authorization:
// <apiKey>` and `x-xdr-auth-id: <apiKeyId>` (research.md Decision 1/3) — the
// cheapest real read available, and the same operation the read plugin's
// `listIncidents` calls, so verify() exercises the exact path the plugin
// depends on. Modeled on `datadog-adapter.ts`'s two-secret-field shape for
// `apiKey`/`apiKeyId`, but `apiBase` is a MANDATORY full-origin URL field
// (Decision 2/M3) — there is no "Cortex XDR Cloud" default the way Datadog
// has `datadoghq.com`, and the config field intentionally stores the FULL
// origin (scheme + host), never a bare hostname: `findUrlFields`/
// `checkUrlFields`'s `new URL()` parse would throw `invalid_url` on a bare
// host, silently refusing every save (the bug this shape fixes — see
// research.md Decision 2's M3 correction).
//
// `keyType` (Decision 11/S1): Cortex XDR's API returns an identical generic
// 401 for a wrong Standard key and a syntactically-valid Advanced key (the
// server has no way to tell "wrong secret" from "right secret, wrong hashing
// scheme" from a raw, unhashed request) — so an Advanced-key selection is
// caught HERE, client-side, before any network call, rather than promising a
// server-side distinguishable error the API cannot actually produce.
//
// `webhookSecret` (research.md Decision 7, M4/M5): the per-connection HMAC
// signing secret Cortex XDR's own webhook notification settings are
// configured with — the exact shape `pagerduty-adapter.ts`'s own
// `webhookSecret` field uses (shown once when the subscription is created,
// pasted in here; used to verify inbound `X-XDR-HMAC-SHA256` signatures, not
// touched by `verify()` itself).
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export class CortexXdrIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'cortex-xdr';
  readonly name = 'Cortex XDR';
  // M2 correction: 'security' alone is not itself the tag that makes this a
  // telemetry-marketplace-visible or install-eligible source —
  // `marketplace.service.ts`'s `SOURCE_CAPABILITY` and
  // `integrations.service.ts`'s install/configure gates key off
  // `capabilities.includes('telemetry')`. Matches the AWS adapter's own
  // `['telemetry', 'cloud', 'security']` precedent.
  readonly capabilities = ['telemetry', 'security'] as const;
  readonly docsPath = 'integrations/cortex-xdr';
  readonly configSchema = {
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        type: 'secret' as const,
        required: true,
        help: 'Cortex XDR Standard-type API key (Settings → Configurations → Integrations → API Keys).',
      },
      {
        key: 'apiKeyId',
        label: 'API key ID',
        type: 'secret' as const,
        required: true,
        help: 'The numeric API Key ID shown next to the key when it was generated.',
      },
      {
        key: 'apiBase',
        label: 'Tenant API base URL',
        type: 'url' as const,
        required: true,
        help: 'Your Cortex XDR API origin, e.g. https://api-<tenant>.xdr.us.paloaltonetworks.com — the FULL URL including scheme, no path.',
      },
      {
        key: 'keyType',
        label: 'API key type',
        type: 'select' as const,
        required: true,
        options: ['standard', 'advanced'],
        help: 'Only Standard-type keys are supported today. Selecting Advanced fails fast with a clear message rather than a confusing generic auth error.',
      },
      {
        key: 'webhookSecret',
        label: 'Webhook signing secret',
        type: 'secret' as const,
        required: false,
        help: "The signing secret configured in Cortex XDR's own webhook notification settings — used to verify inbound X-XDR-HMAC-SHA256 signatures. Leave blank until the webhook trigger is set up.",
      },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    // S1/Decision 11: caught before any network call — Cortex XDR's API
    // cannot itself distinguish a wrong Standard key from a valid Advanced
    // one (both 401).
    if (config.keyType === 'advanced') {
      return { ok: false, status: 'failed', detail: 'Advanced API keys are not yet supported — generate a Standard key instead' };
    }

    const apiKey = String(config.apiKey ?? '');
    if (!apiKey) return { ok: false, status: 'failed', detail: 'apiKey required' };
    const apiKeyId = String(config.apiKeyId ?? '');
    if (!apiKeyId) return { ok: false, status: 'failed', detail: 'apiKeyId required' };
    const apiBase = String(config.apiBase ?? '').replace(/\/+$/, '');
    if (!apiBase) return { ok: false, status: 'failed', detail: 'apiBase required' };

    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`${apiBase}/public_api/v1/incidents/get_incidents/`, {
        method: 'POST',
        headers: {
          Authorization: apiKey,
          'x-xdr-auth-id': apiKeyId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ request_data: { filters: [], search_from: 0, search_to: 1 } }),
      });
      if (r.status === 401) return { ok: false, status: 'failed', detail: 'Cortex XDR API key rejected (401)' };
      // S6: a real under-scoped-but-valid key returns 403 — a distinct
      // message from 401, not folded into a generic "host unreachable" one.
      if (r.status === 403) {
        return {
          ok: false,
          status: 'failed',
          detail: "Cortex XDR API key valid but lacks permission for this call (403) — check the key's assigned role",
        };
      }
      if (!r.ok) return { ok: false, status: 'failed', detail: `Cortex XDR validate HTTP ${r.status}` };
      return { ok: true, status: 'connected', detail: 'Cortex XDR tenant verified' };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }
}
