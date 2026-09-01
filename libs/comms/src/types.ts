// types.ts — stakeholder comms model (feature 009). Outbound is the ONLY egress,
// so every message is draft → human approval (version-bound) → send-at-most-once
// via an adapter; the default adapter is dry-run/simulation (no real external send).

export interface IncidentStateInput {
  severity?: string;      // e.g. SEV-2
  impact?: string;        // human-readable impact
  status?: string;        // e.g. investigating | mitigating | resolved
  entity?: string;        // affected entity
  nextUpdateMins?: number; // minutes until the next promised update
}

export interface StatusUpdateDraft {
  severity: string;
  impact: string;
  status: string;
  nextUpdate: string;
  text: string;
}

export type MessageStatus = 'drafted' | 'approved' | 'sent' | 'failed';

/**
 * One interactive affordance on an outbound message (Landfall Edge US8).
 *
 * ⚠️ PROVIDER-NEUTRAL BY CONSTRUCTION, and that is the point rather than a
 * style preference. Slack renders these as Block Kit buttons; the simulation
 * adapter renders them as text in its dry-run preview; another provider renders
 * them however it can. Putting a Slack `blocks` array on this port instead
 * would make `libs/comms` — the ONE egress boundary — carry one provider's wire
 * format, and every other adapter would then have to either understand Block
 * Kit or silently drop the affordance.
 *
 * `id` is the VERB and `value` is the SUBJECT, deliberately split: the pair
 * survives a provider that caps one of them (Slack caps a button `value` at
 * 2000 characters), and one opaque blob is what makes an inbound payload
 * unreadable in a support thread six months later.
 */
export interface OutboundAction {
  id: string;
  label: string;
  value: string;
  style?: 'primary' | 'danger';
}

export interface OutboundMessage {
  messageId: string;
  version: string;
  channel: string;
  body: string;
  kind: string; // status-update | milestone
  /** Interactive affordances, when the message carries any. Part of the
   * VERSIONED content — see `versionOf`. */
  actions?: OutboundAction[];
  status: MessageStatus;
  approvedByHuman: boolean;
  approvedVersion?: string;
  approvedBy?: string;
  sent: boolean;
  sentBy?: string;
  simulated?: boolean;
  result?: CommsAdapterResult;
}

export interface CommsAdapterResult {
  ok: boolean;
  simulated: boolean;
  output?: string;
  error?: string;
}

export interface SendGuardDecision {
  ok: boolean;
  reason?: 'not-approved' | 'approver-not-human' | 'version-mismatch' | 'already-sent' | 'no-adapter' | 'unknown-message';
}

export interface CommsEvent {
  seq?: number;
  type: string;
  actorType?: 'human' | 'system';
  occurredAt?: string;
  payload: Record<string, unknown>;
}

export const COMMS_EVENT_TYPES = {
  drafted: 'comms.message.drafted',
  approved: 'comms.message.approved',
  sent: 'comms.message.sent',
  failed: 'comms.message.failed',
  inbound: 'comms.inbound',
} as const;
