// pagerduty-comms-adapter.ts — the PagerDuty CommsAdapter (195-paging-sync).
//
// `adapter.ts` is THE egress boundary: a PagerDuty ack/resolve/note is a comms
// message like any other — drafted, approved (a REAL per-message human approval,
// NEVER a standing/auto approval — see `CommsService.approve`'s
// `viaStandingApproval` guard, senior design review finding M4) and sent through
// `CommsService`, and this adapter is what `send` dispatches to.
//
// REGISTERED UNCONDITIONALLY (senior design review finding M5): unlike Slack/
// Buzz/Teams/Telegram, this adapter is NOT gated behind `isRealEgress` — an org
// with PagerDuty configured and no chat provider configured must still get a
// real write once it enables PagerDuty writes specifically. Each call to `send()`
// resolves the tenant's OWN write-access (config + write-enabled flag) via the
// injected `resolveAccess` port, and returns an EXPLICIT `failed` result — never
// `simulated: true` — when disabled or unconfigured (finding S7): this adapter
// always claims a `pagerduty:` channel, so `SimulationCommsAdapter` never gets a
// chance to answer one, and a silent-looking "sent, simulated" success is exactly
// what a customer who has not opted in must never see.
//
// Dependency inversion, exactly as `buzz-comms-adapter.ts`: this module does not
// import @landfall/integrations. The per-tenant write access (client + flag) comes
// in through one injected port, so libs/comms stays free of provider I/O.
import { parsePagingTarget } from './paging-target';
import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import type { CommsAdapterResult } from './types';

export interface PagerDutyWriteResult {
  ok: boolean;
  output?: string;
  error?: string;
}

/** The tenant's resolved PagerDuty write client — SERVER-SIDE ONLY. */
export interface PagerDutyWriteClient {
  acknowledge(pdIncidentId: string): Promise<PagerDutyWriteResult>;
  resolve(pdIncidentId: string): Promise<PagerDutyWriteResult>;
  addNote(pdIncidentId: string, body: string): Promise<PagerDutyWriteResult>;
}

/**
 * Whether — and how — this tenant can perform a real PagerDuty write right now.
 *
 * A discriminated result rather than `| undefined` (the Buzz precedent) because
 * the two failure reasons need two different, honest error messages: "not
 * configured at all" is a different admin action from "configured, but writes
 * are not enabled" (research.md R4/R11).
 */
export type PagerDutyWriteAccess =
  | { ok: true; client: PagerDutyWriteClient }
  | { ok: false; reason: 'not-configured' | 'writes-disabled' };

export type PagerDutyWriteAccessResolver = (tenantId: string) => Promise<PagerDutyWriteAccess>;

export class PagerDutyCommsAdapter implements CommsAdapter {
  readonly id = 'pagerduty';

  constructor(private readonly resolveAccess: PagerDutyWriteAccessResolver) {}

  channelKinds(): string[] {
    return ['pagerduty'];
  }

  supports(channel: string): boolean {
    return channel.startsWith('pagerduty:');
  }

  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    const access = await this.resolveAccess(ctx.tenantId);
    if (!access.ok) {
      return {
        ok: false,
        simulated: false,
        error: access.reason === 'writes-disabled' ? 'pagerduty writes not enabled for this tenant' : 'pagerduty not configured for tenant',
      };
    }
    let target;
    try {
      target = parsePagingTarget(msg.channel);
    } catch (e) {
      return { ok: false, simulated: false, error: (e as Error).message };
    }
    if (target.provider !== 'pagerduty') {
      return { ok: false, simulated: false, error: 'channel does not address pagerduty' };
    }
    try {
      const result =
        target.action === 'note'
          ? await access.client.addNote(target.externalId, msg.body)
          : target.action === 'acknowledge'
            ? await access.client.acknowledge(target.externalId)
            : await access.client.resolve(target.externalId);
      return result.ok
        ? { ok: true, simulated: false, output: result.output ?? '' }
        : { ok: false, simulated: false, error: result.error ?? 'pagerduty rejected the write' };
    } catch (e) {
      // Never the provider's raw response body in a timeline event: the error is summarized.
      return { ok: false, simulated: false, error: `pagerduty error: ${(e as Error).message.slice(0, 200)}` };
    }
  }
}
