// opsgenie-adapter.ts — Opsgenie integration (feature 018d + 195). Verify =
// GET /v2/account with a GenieKey (see research.md). Key is user-supplied at
// runtime; injected fetch for tests. EU accounts use api.eu.opsgenie.com.
//
// 195-paging-sync: `acknowledge`/`close`/`addNote` are the write half, called
// exclusively through `OpsgenieCommsAdapter` (@landfall/comms) via the comms
// `draft → approve → send` gate — never autonomously. Every write sets
// `user: OPSGENIE_WRITEBACK_ACTOR` in the request body (Opsgenie's own
// free-text, unvalidated requester-attribution field), which the inbound
// webhook echoes back verbatim and `opsgenie-link.service.ts` uses to recognize
// and skip Landfall's own writes (senior design review finding M6) — see
// `libs/comms/src/opsgenie-comms-adapter.ts`'s header for the full rationale.
// FR-010/R7 (EOL 2027-04-05): this file's write methods are isolated here, no
// shared abstraction with the PagerDuty write path.
//
// Opsgenie's acknowledge/close/notes endpoints are ASYNCHRONOUS: `202
// {requestId}` means "accepted", not "completed" (senior design review finding
// S4) — a synchronous `401`/`403` (missing Update Access) is the one outcome
// this feature treats as an immediate, confirmed failure.
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

/**
 * The free-text `user` attribution every Opsgenie write this feature performs
 * sets on its request body (senior design review finding M6). Canonical here
 * (NOT in `@landfall/comms` — `libs/integrations` never imports that lib, and
 * `libs/comms` never imports this one, the established dependency-inversion
 * discipline every other comms adapter's header already states) because this is
 * the one file that actually builds the request body. `opsgenie-link.service.ts`
 * (apps/core-api) imports it from here to recognize the same value on the
 * inbound echo.
 */
export const OPSGENIE_WRITEBACK_ACTOR = 'landfall-writeback';

/** Injectable fetch-based write client seam — mirrors `verify()`'s existing
 * `ctx.fetchImpl` pattern so every write is unit-testable with no real
 * `api.opsgenie.com`/`api.eu.opsgenie.com` call. */
export interface OgWriteOutcome {
  ok: boolean;
  requestId?: string;
  error?: string;
}

export class OpsgenieIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'opsgenie';
  readonly name = 'Opsgenie';
  readonly capabilities = ['paging'] as const;
  // Feature 20260818 (US4): apps/docs/src/pages/integrations/Opsgenie.tsx —
  // narrates both this read connection and the already-shipped (feature 052)
  // POST /triggers/opsgenie trigger webhook in one page.
  readonly docsPath = 'integrations/opsgenie';
  readonly configSchema = {
    fields: [
      { key: 'apiKey', label: 'API key (GenieKey)', type: 'secret' as const, required: true, help: 'Opsgenie API integration key' },
      { key: 'region', label: 'Region', type: 'select' as const, required: false, options: ['us', 'eu'], help: 'EU accounts use api.eu.opsgenie.com' },
    ],
  };

  async verify(config: IntegrationConfigValues, ctx: VerifyContext): Promise<HealthResult> {
    const key = String(config.apiKey ?? '');
    if (!key) return { ok: false, status: 'failed', detail: 'apiKey required' };
    const host = config.region === 'eu' ? 'api.eu.opsgenie.com' : 'api.opsgenie.com';
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`https://${host}/v2/account`, { headers: { authorization: `GenieKey ${key}` } });
      return r.ok ? { ok: true, status: 'connected', detail: 'connected to Opsgenie' } : { ok: false, status: 'failed', detail: `Opsgenie HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, status: 'failed', detail: (e as Error).message };
    }
  }

  private host(config: IntegrationConfigValues): string {
    return config.region === 'eu' ? 'api.eu.opsgenie.com' : 'api.opsgenie.com';
  }

  private async write(config: IntegrationConfigValues, ctx: WriteContext, path: string, body: Record<string, unknown>): Promise<OgWriteOutcome> {
    const key = String(config.apiKey ?? '');
    if (!key) return { ok: false, error: 'apiKey required' };
    const f = ctx.fetchImpl ?? globalThis.fetch;
    try {
      const r = await f(`https://${this.host(config)}${path}`, {
        method: 'POST',
        headers: { authorization: `GenieKey ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, user: OPSGENIE_WRITEBACK_ACTOR }),
      });
      // 401/403 come back SYNCHRONOUSLY (missing Update Access) — an immediate,
      // confirmed failure, unlike the 202 accept-only success path (S4).
      if (!r.ok) return { ok: false, error: `Opsgenie HTTP ${r.status}` };
      const data = (await r.json().catch(() => ({}))) as { requestId?: string };
      return { ok: true, requestId: data.requestId };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** `POST /v2/alerts/{id}/acknowledge` — `202 {requestId}` on accept (S4: this
   * means "Opsgenie accepted the request", not "the alert is now acknowledged"). */
  async acknowledge(config: IntegrationConfigValues, alertId: string, ctx: WriteContext = {}): Promise<OgWriteOutcome> {
    return this.write(config, ctx, `/v2/alerts/${encodeURIComponent(alertId)}/acknowledge`, {});
  }

  /** `POST /v2/alerts/{id}/close` — same async-accept contract as `acknowledge`. */
  async close(config: IntegrationConfigValues, alertId: string, ctx: WriteContext = {}): Promise<OgWriteOutcome> {
    return this.write(config, ctx, `/v2/alerts/${encodeURIComponent(alertId)}/close`, {});
  }

  /** `POST /v2/alerts/{id}/notes` — the room-link note and any mirrored status update. */
  async addNote(config: IntegrationConfigValues, alertId: string, body: string, ctx: WriteContext = {}): Promise<OgWriteOutcome> {
    return this.write(config, ctx, `/v2/alerts/${encodeURIComponent(alertId)}/notes`, { note: body });
  }
}

/** Write methods only need an injectable fetch — `tenantId`/`nowMs` from the
 * full `VerifyContext` are irrelevant to them, so this is a narrower type
 * rather than forcing every call site to fabricate a `tenantId`. */
type WriteContext = Pick<VerifyContext, 'fetchImpl'>;
