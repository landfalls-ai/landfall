// opsgenie-comms-adapter.ts — the Opsgenie CommsAdapter (195-paging-sync).
// Mirrors pagerduty-comms-adapter.ts's shape; see its header for the shared
// rationale (registered unconditionally — M5; explicit failed, never simulated
// — S7; never eligible for standing approval — M4, enforced in CommsService).
//
// FR-010/R7 (Opsgenie EOL, 2027-04-05): this file, `libs/integrations/src/
// opsgenie-adapter.ts`'s write methods, and `opsgenie-link.service.ts`'s M6
// addition are the whole Opsgenie write surface — no shared abstraction with the
// PagerDuty write path beyond the `paging-target.ts` convention both already
// follow structurally, so deleting Opsgenie support at EOL touches only
// Opsgenie-named files.
import { parsePagingTarget } from './paging-target';
import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import type { CommsAdapterResult } from './types';

// The `user: 'landfall-writeback'` attribution this feature sets on every
// Opsgenie write (research.md R2/R6, senior design review finding M6) is set by
// the WRITE CLIENT this adapter is handed (bound in apps/core-api against
// `@landfall/integrations`'s `OPSGENIE_WRITEBACK_ACTOR`, the canonical
// definition — this module deliberately does not import `@landfall/integrations`
// and carries no copy of the constant itself, per the dependency-inversion
// discipline every comms adapter's header states).

export interface OpsgenieWriteResult {
  ok: boolean;
  /** Opsgenie's async accept id (`202 {requestId}`) — a `sent` outcome means
   * "Opsgenie accepted the request", NOT that the action has completed (S4). */
  requestId?: string;
  error?: string;
}

/** The tenant's resolved Opsgenie write client — SERVER-SIDE ONLY. */
export interface OpsgenieWriteClient {
  acknowledge(alertId: string): Promise<OpsgenieWriteResult>;
  close(alertId: string): Promise<OpsgenieWriteResult>;
  addNote(alertId: string, body: string): Promise<OpsgenieWriteResult>;
}

export type OpsgenieWriteAccess =
  | { ok: true; client: OpsgenieWriteClient }
  | { ok: false; reason: 'not-configured' | 'writes-disabled' };

export type OpsgenieWriteAccessResolver = (tenantId: string) => Promise<OpsgenieWriteAccess>;

export class OpsgenieCommsAdapter implements CommsAdapter {
  readonly id = 'opsgenie';

  constructor(private readonly resolveAccess: OpsgenieWriteAccessResolver) {}

  channelKinds(): string[] {
    return ['opsgenie'];
  }

  supports(channel: string): boolean {
    return channel.startsWith('opsgenie:');
  }

  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    const access = await this.resolveAccess(ctx.tenantId);
    if (!access.ok) {
      return {
        ok: false,
        simulated: false,
        error: access.reason === 'writes-disabled' ? 'opsgenie writes not enabled for this tenant' : 'opsgenie not configured for tenant',
      };
    }
    let target;
    try {
      target = parsePagingTarget(msg.channel);
    } catch (e) {
      return { ok: false, simulated: false, error: (e as Error).message };
    }
    if (target.provider !== 'opsgenie') {
      return { ok: false, simulated: false, error: 'channel does not address opsgenie' };
    }
    try {
      const result =
        target.action === 'note'
          ? await access.client.addNote(target.externalId, msg.body)
          : target.action === 'acknowledge'
            ? await access.client.acknowledge(target.externalId)
            : await access.client.close(target.externalId);
      return result.ok
        ? { ok: true, simulated: false, output: result.requestId ? `accepted (requestId=${result.requestId})` : 'accepted' }
        : { ok: false, simulated: false, error: result.error ?? 'opsgenie rejected the write' };
    } catch (e) {
      return { ok: false, simulated: false, error: `opsgenie error: ${(e as Error).message.slice(0, 200)}` };
    }
  }
}
