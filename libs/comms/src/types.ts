// types.ts — stakeholder comms model (feature 009). Outbound is the ONLY egress,
// so every message is draft → human approval (version-bound) → send-at-most-once
// via an adapter; the default adapter is dry-run/simulation (no real external send).

/**
 * One finding the room has ADMITTED to its main context — the caller filters;
 * the formatter never decides admission. `claimClass` is the claim's class
 * (`observation` | `correlation` | `causal` | `directive`), which decides
 * whether the draft calls it the cause or only what we know. Oldest first.
 */
export interface EstablishedFindingInput {
  statement: string;
  claimClass?: string;
}

export interface IncidentStateInput {
  title?: string;         // the incident's title, as the room set it
  displayId?: string;     // the room's display id ("Acme 42"), the fallback headline
  severity?: string;      // e.g. SEV-2; absent/placeholder ⇒ no tag at all
  impact?: string;        // human-readable impact, when a person supplied one
  status?: string;        // the projected status: open | investigating | mitigating | resolved | ...
  stage?: string;         // the lifecycle stage: triggered | converging | mitigating | landfall
  alertRecovered?: boolean; // the latest provider follow-up reported the alert recovered
  entity?: string;        // affected entity
  findings?: EstablishedFindingInput[]; // admitted findings, oldest first
  nextUpdateMins?: number; // minutes until the next promised update
}

/** The four statuses a stakeholder update speaks in (the status-page vocabulary). */
export type StatusWord = 'investigating' | 'identified' | 'monitoring' | 'resolved';

export interface StatusUpdateDraft {
  /** The first line's subject: the incident title, or a fallback. */
  title: string;
  /** `SEV-2` etc., or `null` when no severity is set (the draft carries no tag). */
  severity: string | null;
  status: StatusWord;
  impact: string | null;
  /** The established findings as one line, or `null` when none are admitted. */
  cause: string | null;
  nextUpdate: string;
  /** The whole draft, one line per part, ready for a person to edit. */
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
  /** The named rule a SYSTEM approval was recorded under (never set for a human
   * approval). `canSend` accepts only the rules it names. */
  approvedByRule?: string;
  approvedVersion?: string;
  approvedBy?: string;
  /** The approver's display name, when the approval recorded one. */
  approvedByName?: string;
  sent: boolean;
  sentBy?: string;
  simulated?: boolean;
  result?: CommsAdapterResult;
  /** On a page that followed the person's saved contact order: which kind they
   * preferred, which kind was used, and whether phone was skipped as not yet
   * supported (specs/20261017-oncall-contact-details, M4). Kinds only. */
  contactChoice?: ContactChoiceRecord;
}

/** Mirrors `ContactChoice` in `@landfall/oncall`, restated so this lib takes no
 * dependency on it. */
export interface ContactChoiceRecord {
  preferred: 'slack' | 'email' | 'phone';
  used: 'slack' | 'email' | 'none';
  note?: 'phone-unsupported';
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
