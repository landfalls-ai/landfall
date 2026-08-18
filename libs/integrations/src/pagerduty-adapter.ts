// pagerduty-adapter.ts — the PagerDuty integration (feature 018c + 028). The
// feature-028 READ-ONLY `readOnCall` operation (`GET /oncalls`, new `oncall-read`
// capability) now uses the OFFICIAL `@pagerduty/pdjs` client (research D3). Both it
// and the health check use the user's REST API token supplied in the wizard at
// runtime — never held by the framework/autopilot. This adapter NEVER writes to
// PagerDuty.
//
// INJECTABLE SEAM: the pdjs client is created by a factory (constructor arg) so
// every unit/contract/integration test injects a FAKE client — no real
// pagerduty.com call is ever made in a test. `verify()` keeps its injected-`fetch`
// path (feature 018) so its existing contract test is undisturbed.
import { api } from '@pagerduty/pdjs';
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

/** One resolved on-call responder (read-only projection of GET /oncalls). */
export interface OnCallReadResponder {
  id: string;
  name: string;
  email?: string;
  role: 'primary' | 'secondary' | 'other';
  escalationPolicyRef: string;
}

export interface OnCallReadResult {
  responders: OnCallReadResponder[];
  outcome: 'resolved' | 'no-oncall';
}

export interface OnCallQuery {
  escalationPolicyIds?: string[];
  serviceIds?: string[];
}

/** The minimal slice of the pdjs client this adapter uses (read-only GET). The real
 * `api({token})` client satisfies it structurally; tests inject a fake. */
export interface PdClientLike {
  get(resource: string, params?: { data?: Record<string, unknown> }): Promise<{ ok?: boolean; status?: number; data?: unknown }>;
}

/** Build a read-only pdjs client for a REST token. Injected in tests; the default
 * constructs the official `@pagerduty/pdjs` client. */
export type PdClientFactory = (token: string) => PdClientLike;

const defaultPdClientFactory: PdClientFactory = (token) => api({ token, tokenType: 'token' }) as unknown as PdClientLike;

/** Map a PagerDuty escalation_level (1 = primary, 2 = secondary, …) to our role. */
function roleForLevel(level: unknown): 'primary' | 'secondary' | 'other' {
  const n = typeof level === 'number' ? level : Number(level);
  if (n === 1) return 'primary';
  if (n === 2) return 'secondary';
  return 'other';
}

export class PagerDutyIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'pagerduty';
  readonly name = 'PagerDuty';
  // 028: add the read-only `oncall-read` capability alongside `paging`.
  readonly capabilities = ['paging', 'oncall-read'] as const;
  // Feature 20260818 (US3): the guide was already published (apps/docs/src/pages/integrations/PagerDuty.tsx)
  // but this field was simply never set, so ProviderDetail.tsx's "Setup docs" link never rendered.
  readonly docsPath = 'integrations/pagerduty';
  readonly configSchema = {
    fields: [
      { key: 'apiToken', label: 'REST API token', type: 'secret' as const, required: true, help: 'PagerDuty REST API token (read access)' },
      // Story #206 / task #237. The shared secret PagerDuty issues per webhook
      // SUBSCRIPTION — a different credential from the REST API token above, and
      // deliberately OPTIONAL: inbound webhooks are opt-in, and until a tenant
      // sets this every delivery for that tenant is refused. Configuring it is
      // what turns `POST /triggers/pagerduty/:slug` on; there is no separate
      // feature flag, because a flag that can be on while the secret is unset
      // would only mean "the route exists and rejects everything".
      { key: 'webhookSecret', label: 'Webhook v3 signing secret', type: 'secret' as const, required: false, help: 'Shown once when you create the PagerDuty webhook subscription; used to verify inbound X-PagerDuty-Signature' },
    ],
  };

  constructor(private readonly clientFactory: PdClientFactory = defaultPdClientFactory) {}

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const token = String(config.apiToken ?? '');
    if (!token) return { ok: false, status: 'failed', detail: 'apiToken required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f('https://api.pagerduty.com/abilities', {
        headers: { authorization: `Token token=${token}`, accept: 'application/vnd.pagerduty+json;version=2' },
      });
      if (r.ok) return { ok: true, status: 'connected', detail: 'connected to PagerDuty' };
      return { ok: false, status: 'failed', detail: `PagerDuty HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }

  /**
   * READ-ONLY current on-call resolution (feature 028). Calls `GET /oncalls`
   * filtered by escalation policy (or service) and returns the current on-call
   * responders. Never writes. Throws on transport/HTTP error so the caller can
   * record an honest `lookup-failed` (it must NOT fabricate a responder).
   */
  async readOnCall(config: IntegrationConfigValues, q: OnCallQuery, ctx: VerifyContext): Promise<OnCallReadResult> {
    void ctx; // tenant context part of the operation contract; the client carries the token
    const token = String(config.apiToken ?? '');
    if (!token) throw new Error('apiToken required');

    // pdjs GET: query params (incl. array `[]` filters) travel via `data`. Read-only.
    const data: Record<string, unknown> = { earliest: true };
    if (q.escalationPolicyIds?.length) data['escalation_policy_ids[]'] = q.escalationPolicyIds;
    if (q.serviceIds?.length) data['service_ids[]'] = q.serviceIds;

    const res = await this.clientFactory(token).get('/oncalls', { data });
    if (res?.ok === false) throw new Error(`PagerDuty GET /oncalls HTTP ${res.status ?? 'error'}`);
    const body = (res?.data ?? {}) as { oncalls?: Array<Record<string, unknown>> };
    const oncalls = Array.isArray(body?.oncalls) ? body.oncalls : [];

    // De-dupe by user id, keeping the most senior (lowest escalation level → primary).
    const byUser = new Map<string, OnCallReadResponder>();
    for (const oc of oncalls) {
      const user = (oc.user ?? {}) as Record<string, unknown>;
      const id = String(user.id ?? '');
      if (!id) continue;
      const policy = (oc.escalation_policy ?? {}) as Record<string, unknown>;
      const role = roleForLevel(oc.escalation_level);
      const candidate: OnCallReadResponder = {
        id,
        name: String(user.summary ?? user.name ?? id),
        email: typeof user.email === 'string' ? user.email : undefined,
        role,
        escalationPolicyRef: String(policy.id ?? ''),
      };
      const existing = byUser.get(id);
      if (!existing || (role === 'primary' && existing.role !== 'primary')) byUser.set(id, candidate);
    }

    const responders = [...byUser.values()];
    return { responders, outcome: responders.length ? 'resolved' : 'no-oncall' };
  }
}
