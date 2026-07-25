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

/** A responder's join state relative to the war-room conversation. */
export type JoinStatus = 'not-joined' | 'joined-present' | 'joined-left';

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
