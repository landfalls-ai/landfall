// paging-target.ts — the comms channel string that selects PagerDutyCommsAdapter/
// OpsgenieCommsAdapter and carries the write VERB (195-paging-sync, senior design
// review finding M1).
//
// THE VERB LIVES HERE, NOT IN A SEPARATE `action` FIELD. The real `OutboundEnvelope`
// port is `{channel, body, actions?}` and always has been — an earlier draft of this
// feature invented a parallel `action` field that never reached the adapter and was
// never folded into `versionOf`'s hash, so a human's approval never actually bound the
// specific verb approved. Encoding the verb in `channel` instead is the
// `BuzzCommsAdapter`/`parseBuzzTarget` precedent (`libs/buzz-bridge/src/target.ts`):
// `channel` is already part of `versionOf(channel, body, actions)`'s hash and every
// `drafted`/`sent` event's payload, so the verb becomes version-bound for free, with
// zero changes to `OutboundEnvelope`, `DraftBody`, `versionOf`, or `reduceMessage`.
//
//   pagerduty:acknowledge:<pdIncidentId>
//   pagerduty:resolve:<pdIncidentId>
//   pagerduty:note:<pdIncidentId>
//   opsgenie:acknowledge:<ogAlertId>
//   opsgenie:close:<ogAlertId>
//   opsgenie:note:<ogAlertId>
//
// Deliberately NO `pagerduty:new`/create verb: "create a new PD incident from the
// room" is out of scope for v1 (senior design review findings M2/M3 — see spec.md).
//
// This is the ONLY parser of this string; `PagerDutyCommsAdapter`, `OpsgenieCommsAdapter`,
// `PagingLinkService`, and the frontend action-button component all use it.

export type PagingProvider = 'pagerduty' | 'opsgenie';
export type PagingAction = 'acknowledge' | 'resolve' | 'close' | 'note';

export interface PagingTarget {
  provider: PagingProvider;
  action: PagingAction;
  /** The PagerDuty incident id or Opsgenie alert id this write addresses. Never empty. */
  externalId: string;
}

/** The verbs each provider's write surface actually supports (research.md R1/R2). */
const ACTIONS_BY_PROVIDER: Record<PagingProvider, readonly PagingAction[]> = {
  pagerduty: ['acknowledge', 'resolve', 'note'],
  opsgenie: ['acknowledge', 'close', 'note'],
};

const CHANNEL_RE = /^(pagerduty|opsgenie):([a-z]+):(.+)$/;

/** Is this channel string addressed at a paging provider at all (well-formed or not)? */
export function isPagingChannel(channel: string): boolean {
  return channel.startsWith('pagerduty:') || channel.startsWith('opsgenie:');
}

export function encodePagingTarget(target: PagingTarget): string {
  assertValid(target.provider, target.action, target.externalId);
  return `${target.provider}:${target.action}:${target.externalId}`;
}

export function parsePagingTarget(channel: string): PagingTarget {
  const m = CHANNEL_RE.exec(channel);
  if (!m) {
    throw new Error(`paging-target: not a valid paging channel: ${channel}`);
  }
  const [, provider, action, externalId] = m;
  assertValid(provider as PagingProvider, action as PagingAction, externalId);
  return { provider: provider as PagingProvider, action: action as PagingAction, externalId };
}

function assertValid(provider: PagingProvider, action: PagingAction, externalId: string): void {
  const allowed = ACTIONS_BY_PROVIDER[provider];
  if (!allowed) {
    throw new Error(`paging-target: unknown provider "${provider}"`);
  }
  if (!allowed.includes(action)) {
    throw new Error(`paging-target: "${action}" is not a valid ${provider} verb (expected one of ${allowed.join(', ')})`);
  }
  if (!externalId || externalId.includes(':')) {
    throw new Error('paging-target: external id must be non-empty and contain no ":"');
  }
}
