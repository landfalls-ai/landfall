// types.ts — on-call paging + Slack-channel-mirror + on-call-presence model
// (feature 028). Everything here is a PROJECTION of the incident event timeline —
// no new tenant-data tables, only new event *types* (`oncall.*`) plus paging that
// rides the feature-009 `comms.*` family. Pure & framework-free, exactly like
// libs/scribe / libs/edge-consolidation / libs/dual-track.
//
// SAFETY: nothing in this lib performs I/O. It builds DRAFTS + projections only;
// every real send is gated by feature-009's egress (human approval + at-most-once)
// and only reaches a real provider when a tenant admin has configured creds AND
// enabled real egress. The default everywhere is the dry-run simulation adapter.

/** On-call role/level as reported by PagerDuty. */
export type OnCallRole = 'primary' | 'secondary' | 'other';

/** Outcome of one PagerDuty on-call lookup — honest, never fabricated (FR-002). */
export type ResolutionOutcome = 'resolved' | 'no-oncall' | 'lookup-failed';

/** A responder's join state relative to the war-room conversation. `acknowledged`
 * (feature 055) sits between `not-joined` and the presence-derived states: it is
 * reported only for a responder who has acknowledged the CURRENT paging round and
 * has no presence at all — presence is the stronger, more current signal, so
 * `joined-present`/`joined-left` always take precedence over a mere click. */
export type JoinStatus = 'not-joined' | 'acknowledged' | 'joined-present' | 'joined-left';

/** Whether a responder maps to a reachable Slack account. `unmatched` is surfaced,
 * never silently dropped (FR-018). */
export type SlackReachable = 'reachable' | 'unmatched';

/** Which adapter served a send (derived from feature-018 config). `simulated` is
 * the default; `real` only when creds are configured AND real egress is enabled. */
export type EgressMode = 'simulated' | 'real';

/** Provenance tying a responder back to the PagerDuty lookup (Principle IV). */
export interface OnCallProvenance {
  lookupSeq: number;
  query: string;
}

/** A person PagerDuty reports as currently on-call. Projection of `oncall.resolved`. */
export interface OnCallResponder {
  responderId: string;
  displayName: string;
  email?: string;
  slackHandle?: string;
  slackReachable: SlackReachable;
  role: OnCallRole;
  escalationPolicyRef: string;
  provenance: OnCallProvenance;
}

/** Event-sourced record of one PagerDuty lookup for an incident. */
export interface OnCallResolution {
  lookupSeq: number;
  outcome: ResolutionOutcome;
  responders: OnCallResponder[];
  serviceRef: string;
  query: string;
  at: string;
  /** Optional honest detail for a failed/empty lookup (surfaced to a human). */
  detail?: string;
}

/** The full history of resolutions (latest wins for the current roster). */
export interface RosterHistory {
  current: OnCallResolution;
  history: OnCallResolution[];
}

/** Outcome of one PagerDuty on-call SCHEDULE lookup (feature 059). Deliberately a
 * separate type from `ResolutionOutcome`: a schedule with nobody rostered right now
 * is `no-coverage` (a gap in the rotation), which is a different fact from a service
 * having no on-call responder at all. Both are honest, never fabricated. */
export type ScheduleResolutionOutcome = 'resolved' | 'no-coverage' | 'lookup-failed';

/** One shift on an on-call schedule: everyone covering it, and when it runs.
 * `responders` reuses `OnCallResponder` — a shift is a different span of time, not a
 * different shape of person. */
export interface ScheduleShift {
  responders: OnCallResponder[];
  startsAt: string;
  endsAt: string;
}

/** Event-sourced record of one schedule lookup: who is on now, and who is on next.
 * Mirrors `OnCallResolution`'s shape (same lookupSeq/query/at/detail provenance), but
 * projects a rotation rather than a point-in-time roster. `current`/`next` are `null`
 * — never omitted, never a fabricated responder — when the schedule has no such shift. */
export interface ScheduleResolution {
  lookupSeq: number;
  outcome: ScheduleResolutionOutcome;
  scheduleRef: string;
  current: ScheduleShift | null;
  next: ScheduleShift | null;
  query: string;
  at: string;
  /** Optional honest detail for a failed/uncovered lookup (surfaced to a human). */
  detail?: string;
}

/** A handoff falling DURING an open incident, computed from a `ScheduleResolution`
 * for the room to warn about. NOT persisted — this is a derived view, like `JoinState`;
 * the durable record of a handoff that actually occurred is `HandoffRecord`. */
export interface HandoffWarning {
  outgoing: OnCallResponder;
  incoming: OnCallResponder;
  handoffAt: string;
  minutesUntil: number;
}

/** The durable record of a handoff that occurred during an incident. Display names are
 * captured alongside the ids so the timeline stays readable without a later lookup
 * (and never shows a raw id — feature 024). `idempotencyKey` is what makes a concurrent
 * or repeated sweep append exactly one record; `sourceLookupSeq` ties it back to the
 * `ScheduleResolution` it was derived from (Principle IV). */
export interface HandoffRecord {
  seq: number;
  scheduleRef: string;
  outgoingResponderId: string;
  outgoingDisplayName: string;
  incomingResponderId: string;
  incomingDisplayName: string;
  handoffAt: string;
  sourceLookupSeq: number;
  idempotencyKey: string;
}

/** Per on-call responder, derived by joining the roster against presence. Not persisted. */
export interface JoinState {
  responderId: string;
  displayName: string;
  role: OnCallRole;
  join: JoinStatus;
  initials: string;
}

/** The binding between an incident and its dedicated Slack channel + last-mirror state. */
export interface ChannelMirrorState {
  channelRef: string;
  created: boolean;
  pinnedMessageRef?: string;
  lastStatusHash?: string;
  lastMirroredAt?: string;
  frozen: boolean;
}

/** Investigation-status shape mirrored to the channel + status page (reuses the
 * feature-024/026 `w-status` projection shape). */
export interface InvestigationStatus {
  phase: string;
  findings: number;
  hypothesis: string;
  proposal: string;
  /** Whether the incident is still OPEN — drives freeze-on-close (FR-010). */
  open?: boolean;
}

/** Input to buildPagingNotification. `dashboardUrl` + `onboardingSnippet` come from
 * EdgeShareService (fixed, injection-safe template — no user text interpolated). */
export interface PagingInput {
  incidentId: string;
  responder: OnCallResponder;
  resolutionSeq: number;
  /** Untrusted incident notice fields — escaped before rendering (FR-014). */
  notice: { severity?: string; impact?: string; entity?: string };
  dashboardUrl: string;
  /** The FIXED edge-agent onboarding block — passed through verbatim, never built
   * from user text here (FR-007). */
  onboardingSnippet: string;
  /** One-click acknowledgement link for THIS responder and THIS paging round
   * (feature 055, FR-002). Optional: a caller that mints no ticket produces the
   * byte-identical pre-055 body, so paging keeps working if ack-link minting is
   * unavailable — a page without an ack link still wakes someone up. */
  ackUrl?: string;
  /** Epic #640 (classification-aware routing), FR-009: present only when this
   * page was resolved against a category-mapped policy — renders one
   * additional body line naming the policy/team and the classification reason.
   * Absent (today's exact body) for every org-fallback or unrouted page —
   * FR-002/SC-006. `category` is untrusted (an open string, #639) and is
   * escaped the same way the incident notice already is. */
  routedPolicy?: {
    chainSource: EscalationChainSource;
    policyRef: string;
    category: string;
  };
  /** The responder's saved contact order (specs/20261017-oncall-contact-details).
   * Absent for everyone without saved details and for every responder who is not
   * an active member by user id: the page is then byte-identical to before. */
  contact?: PagingContact;
}

/** A way a member asked to be reached (specs/20261017-oncall-contact-details).
 * Mirrors `ContactMethod` in `@landfall/contracts`; this lib takes no dependency
 * on contracts, so the union is restated here. */
export type ContactMethod = 'slack' | 'email' | 'phone';

/**
 * The paging-relevant part of a member's saved contact details, resolved
 * server-side at send time (plan.md M2/M3). It is an INPUT to the pure paging
 * functions only; it is never part of `OnCallResponder` and never written to
 * the timeline. Phone and time zone are deliberately absent: only whether a
 * phone exists matters here, and phone delivery is not supported yet (FR-010).
 */
export interface PagingContact {
  order: ContactMethod[];
  secondEmail?: string;
  hasPhone: boolean;
}

/**
 * What a contact-ordered page chose, recorded on the drafted page as
 * `contactChoice` (plan.md M4). Kinds only: no address, number or zone.
 * `note: 'phone-unsupported'` when phone was the turn the walk skipped on its
 * way to the method it used.
 */
export interface ContactChoice {
  preferred: ContactMethod;
  used: 'slack' | 'email' | 'none';
  note?: 'phone-unsupported';
}

/** The value returned by buildPagingNotification — maps 1:1 onto the feature-009
 * CommsService.draft() input (kind:'page'), plus paging-specific fields recorded on
 * the drafted event payload. */
export interface OutboundDraftInput {
  kind: 'page';
  /** Slack DM/user ref (or channel) for the responder. */
  channel: string;
  /** The rendered message body (notice + dashboard link + onboarding snippet). */
  body: string;
  responderId: string;
  idempotencyKey: string;
  dashboardUrl: string;
  onboardingSnippet: string;
  /** Present only when `PagingInput.contact` was given. Kinds only. */
  contactChoice?: ContactChoice;
}

/** Where an escalation chain came from. `none` is honest, never an empty policy.
 *
 * pluggable-core US4 (research.md R18): `'provider-policy'` replaced
 * `'pagerduty-policy'` — the vendor is no longer part of this domain enum. WHICH
 * provider's policy it was rides in `providerId` on the chain/step/event
 * provenance, so a human reading a timeline still sees "PagerDuty policy P1". */
export type EscalationChainSource = 'provider-policy' | 'org-fallback' | 'none';

/** Outcome of resolving the next escalation step (task #243). `chain-exhausted` and
 * `no-chain` are both LOUD results — this lib never signals "nobody" by returning
 * nothing (story #210 AC4). */
export type EscalationOutcome = 'next-level' | 'chain-exhausted' | 'no-chain';

/** One rung of an escalation chain: everyone paged together at that level. */
export interface EscalationLevel {
  /** 1-based, ascending. Renumbered by `buildEscalationChain` so the caller never
   * has to know whether these came from PagerDuty or from a fallback list. */
  level: number;
  responders: OnCallResponder[];
  /** This level's own ack wait (native policies, specs/20261017-130858-native-oncall).
   * Absent for PagerDuty and fallback levels, which wait the org-wide timeout. */
  waitMinutes?: number;
  /** A native step that resolved to nobody: it stays in a `stableLevels` chain
   * with no responders, and the sweep records the skip instead of paging. */
  skipped?: { reason: 'nobody-on-call'; scheduleIds: string[]; scheduleNames?: string[] };
}

/** The ordered chain to escalate along, from exactly one source (never blended). */
export interface EscalationChain {
  source: EscalationChainSource;
  /** The provider escalation policy this came from; empty for a fallback chain. */
  policyRef: string;
  /** The on-call provider that owns `policyRef` (e.g. 'pagerduty'); absent for a
   * fallback or empty chain. Provenance, so `source` can stay vendor-neutral. */
  providerId?: string;
  levels: EscalationLevel[];
  /** Native chains (review #3): level numbers are kept as given, never
   * renumbered, and skipped levels are kept. Absent everywhere else. */
  stableLevels?: boolean;
}

/** The next escalation step, or an honest account of why there is not one. */
export interface EscalationStep {
  outcome: EscalationOutcome;
  chainSource: EscalationChainSource;
  policyRef: string;
  /** Carried from the chain — see `EscalationChain.providerId`. */
  providerId?: string;
  /** The level to page now; `null` for every non-`next-level` outcome. */
  level: number | null;
  /** Empty for every non-`next-level` outcome — never a fabricated responder. */
  responders: OnCallResponder[];
  /** Levels already paged, folded from the timeline (ascending). */
  attemptedLevels: number[];
  totalLevels: number;
  /** Human-readable reason, present on every non-`next-level` outcome. */
  detail?: string;
  /** Set when the next level of a `stableLevels` chain is a skipped step: the
   * caller records `oncall.escalation.skipped` for it and resolves again. */
  skipped?: { reason: 'nobody-on-call'; scheduleIds: string[]; scheduleNames?: string[] };
  /** The next level's own wait, when the chain carries one. */
  waitMinutes?: number;
}

/** A minimal timeline event shape the projections read (subset of TimelineEventDto). */
export interface OnCallEvent {
  seq?: number;
  type: string;
  actorType?: 'human' | 'system';
  occurredAt?: string;
  payload: Record<string, unknown>;
}

/** Re-export the presence shape so consumers of this lib have one import surface. */
export type { PresenceEntry } from '@landfall/edge-consolidation';

// ---------------------------------------------------------------------------
// Feature 056 / story #211 — standing pre-approval + per-org escalation config
// (2026-08-19). See escalation-outstanding.ts / escalation-approval.ts for the
// pure functions that consume these shapes.
// ---------------------------------------------------------------------------

/** Admin-entered fallback responder — the minimal shape an admin can type. The
 * reading service widens each entry to a full `OnCallResponder`
 * (slackReachable/slackHandle/role/provenance) before it reaches
 * `buildEscalationChain`, the same widening `OnCallService.mapResponders()`
 * already does for PagerDuty-sourced responders. */
export interface FallbackResponder {
  responderId: string;
  displayName: string;
  email?: string;
}

/** Per-org escalation configuration, read from `organizations` columns (never a
 * dedicated table). NULL columns resolve to these documented defaults in the
 * reading code, never a DB-level default. */
export interface EscalationConfig {
  /** NULL column -> 5 (FR-001). */
  timeoutMinutes: number;
  /** NULL column -> [] (FR-005). */
  fallbackResponders: FallbackResponder[];
  /** Present only when the org's on-call source is Landfall: a sha256 of the
   * source and the default native policy's content (review #5). Folded into
   * `escalationPolicyVersionOf`, so editing that policy or switching the source
   * invalidates the standing approval. Absent for every other org. */
  nativePolicyFingerprint?: string;
}

/** The current validity of an org's standing escalation-policy approval, as the
 * sweep reads it. `valid: false` always carries a NAMED reason — never a bare
 * boolean — so a refusal recorded on the timeline is self-explanatory. */
export type StandingApprovalStatus =
  | {
      valid: true;
      version: string;
      approvedByUserId: string;
      approvedByName: string;
      approvedAt: string;
    }
  | {
      valid: false;
      reason: 'no-approval' | 'approval-revoked' | 'approval-version-mismatch';
    };
