// adapter.ts — the CommsAdapter port (feature 009). The ONLY egress boundary.
// Credential-proxied + scoped; never under agent control. The only always-
// registered adapter is dry-run/simulation; real Slack/Buzz/Teams/Telegram
// adapters implement this same interface behind explicit human-configured
// credentials and an explicit per-tenant real-egress enable.

import type { CommsAdapterResult, OutboundAction } from './types';

export interface OutboundEnvelope {
  channel: string;
  body: string;
  /**
   * Interactive affordances (Landfall Edge US8), provider-neutral — see
   * `OutboundAction`. OPTIONAL, and an adapter that cannot render them MUST
   * still send `body`: an affordance is an addition to a message, never the
   * message. Every adapter that existed before this field keeps compiling and
   * keeps behaving identically, because no caller before US8 sets it.
   */
  actions?: readonly OutboundAction[];
}

export interface CommsAdapterContext {
  tenantId: string;
  incidentId: string;
  sentBy: string;
}

export interface CommsAdapter {
  readonly id: string;
  /**
   * The channel KINDS this adapter serves (pluggable-core US4): the prefix of a
   * `<kind>:<target>` channel, e.g. `['teams']` for `teams:` targets. `[]` means
   * "no kind of my own" — the simulation/mock adapters, which answer by list
   * position only. `selectAdapter` prefers a kind match over list order, so
   * adding a provider never depends on where it sits in the array.
   */
  channelKinds(): string[];
  supports(channel: string): boolean;
  send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult>;
}

/** The `<kind>` of a `<kind>:<target>` channel, or undefined for a bare target
 * (a Slack user/channel id, a `#channel`, an email in simulation). */
export function channelKindOf(channel: string): string | undefined {
  const m = /^([a-z][a-z0-9-]*):/.exec(channel);
  return m ? m[1] : undefined;
}

/**
 * Pick the adapter for a channel: an adapter that DECLARES the channel's kind
 * and supports the target wins over list order; otherwise the first adapter
 * whose `supports()` accepts it (the simulation adapter, last and catch-all,
 * answers anything nobody claimed).
 */
export function selectAdapter(adapters: CommsAdapter[], channel: string): CommsAdapter | undefined {
  const kind = channelKindOf(channel);
  if (kind) {
    const byKind = adapters.find((a) => a.channelKinds().includes(kind) && a.supports(channel));
    if (byKind) return byKind;
  }
  return adapters.find((a) => a.supports(channel));
}
