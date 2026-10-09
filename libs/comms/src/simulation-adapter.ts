// simulation-adapter.ts — the dry-run/simulation CommsAdapter (feature 009). The
// ONLY registered adapter: it performs NO real external send, returning a clearly
// labelled simulated result. This keeps the gated egress path fully testable
// without real Slack/Teams credentials (which the autopilot must never wire).

import type { CommsAdapter, CommsAdapterContext, OutboundEnvelope } from './adapter';
import type { CommsAdapterResult } from './types';

export class SimulationCommsAdapter implements CommsAdapter {
  readonly id = 'simulation';

  /** No kind of its own: the catch-all, always last (pluggable-core US4). */
  channelKinds(): string[] {
    return [];
  }

  supports(_channel: string): boolean {
    return true;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    // Landfall Edge US8: the dry-run preview NAMES the affordances rather than
    // dropping them. The default posture for every tenant is simulation, so
    // this string is what an operator actually reads when checking what the
    // bridge would post — a preview that silently omitted the vote buttons
    // would show a message materially different from the one that ships the
    // moment real egress is turned on. Appended, so a message with no actions
    // produces the byte-identical output it always did.
    const actions =
      msg.actions && msg.actions.length
        ? ` with actions [${msg.actions.map((a) => `${a.label}→${a.id}=${a.value}`).join(', ')}]`
        : '';
    return {
      ok: true,
      simulated: true,
      output: `[simulated] would post to ${msg.channel} for incident ${ctx.incidentId}: "${msg.body}"${actions} (no real message sent)`,
    };
  }
}
