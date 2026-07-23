// simulation-adapter.ts — the dry-run/simulation CommsAdapter (feature 009). The
// ONLY registered adapter: it performs NO real external send, returning a clearly
// labelled simulated result. This keeps the gated egress path fully testable
// without real Slack/Teams credentials (which the autopilot must never wire).

import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import type { CommsAdapterResult } from './types';

export class SimulationCommsAdapter implements CommsAdapter {
  readonly id = 'simulation';

  supports(_channel: string): boolean {
    return true;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    return {
      ok: true,
      simulated: true,
      output: `[simulated] would post to ${msg.channel} for incident ${ctx.incidentId}: "${msg.body}" (no real message sent)`,
    };
  }
}
