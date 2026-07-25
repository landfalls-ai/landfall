// pagerduty-adapter.ts — the PagerDuty integration (feature 018c + 028). Health
// check calls the REAL PagerDuty REST API `GET /abilities`; feature 028 adds the
// READ-ONLY `readOnCall` operation (`GET /oncalls`) under a new `oncall-read`
// capability. Both use the user's REST API token supplied in the wizard at runtime
// — never held by the framework/autopilot. `fetch` is injected so this is unit-
// tested with a fixture (NO real API call in CI). This adapter NEVER writes to
// PagerDuty.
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
  readonly configSchema = {
    fields: [
      { key: 'apiToken', label: 'REST API token', type: 'secret' as const, required: true, help: 'PagerDuty REST API token (read access)' },
    ],
  };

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
    const token = String(config.apiToken ?? '');
    if (!token) throw new Error('apiToken required');
    const f = ctx.fetchImpl ?? globalThis.fetch;

    const params = new URLSearchParams();
    for (const id of q.escalationPolicyIds ?? []) params.append('escalation_policy_ids[]', id);
    for (const id of q.serviceIds ?? []) params.append('service_ids[]', id);
    // Only the current on-call assignments; include the user + escalation policy refs.
    params.append('earliest', 'true');
    const url = `https://api.pagerduty.com/oncalls?${params.toString()}`;

    const r = await f(url, {
      headers: { authorization: `Token token=${token}`, accept: 'application/vnd.pagerduty+json;version=2' },
    });
    if (!r.ok) throw new Error(`PagerDuty GET /oncalls HTTP ${r.status}`);
    const body = (await r.json()) as { oncalls?: Array<Record<string, unknown>> };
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
