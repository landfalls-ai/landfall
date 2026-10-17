// types.ts: follow-ups (specs/20261017-120818-jira-follow-ups, data-model.md).
// A follow-up is an incident-scoped action item. Its truth is the `followup.*`
// events on the incident timeline; everything here is the shape those events
// fold into. Pure types, no I/O.

export const FOLLOWUP_EVENT_TYPES = {
  created: 'followup.created',
  updated: 'followup.updated',
  candidateDismissed: 'followup.candidate.dismissed',
  linked: 'followup.linked',
  externalStatus: 'followup.external_status',
  externalUnavailable: 'followup.external_unavailable',
} as const;

export type FollowUpEventType = (typeof FOLLOWUP_EVENT_TYPES)[keyof typeof FOLLOWUP_EVENT_TYPES];

export const FOLLOW_UP_STATUSES = ['open', 'in-progress', 'done', 'dropped'] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

export type FollowUpSourceKind = 'manual' | 'suggestion' | 'improvement';
export type ExternalStatusCategory = 'new' | 'indeterminate' | 'done';
export type ExternalUnavailableReason = 'not-found' | 'forbidden' | 'unauthorized';

/** The system actor the status sweep writes under. */
export const FOLLOW_UP_SYNC_ACTOR = 'follow-up-sync';

/** Bounds from contracts/http.md. */
export const FOLLOW_UP_DESCRIPTION_MAX = 2000;
/** The projection keeps this much of a description (data-model.md). */
export const FOLLOW_UP_PROJECTION_DESCRIPTION_MAX = 500;

/** The minimal timeline event shape the fold reads (a subset of `TimelineEvent`). */
export interface FollowUpEvent {
  seq?: number;
  type: string;
  actorType?: string;
  actorId?: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
}

export interface FollowUpSource {
  kind: FollowUpSourceKind;
  ref?: string;
}

export interface FollowUpLink {
  system: 'jira';
  issueKey: string;
  issueUrl: string;
  /** Display name of who linked it, or "Landfall" when the sweep reconciled it. */
  linkedBy: string;
}

export interface FollowUpExternal {
  statusName?: string;
  statusCategory?: ExternalStatusCategory;
  checkedAt: string;
  unavailable?: ExternalUnavailableReason;
}

/** One entry of a follow-up's history: what changed, in seq order. */
export type FollowUpChange =
  | { kind: 'created' }
  | { kind: 'description' }
  | { kind: 'owner'; ownerName?: string }
  | { kind: 'status'; status: FollowUpStatus }
  | { kind: 'linked'; issueKey: string }
  | { kind: 'external-status'; statusName: string; statusCategory: ExternalStatusCategory }
  | { kind: 'external-unavailable'; reason: ExternalUnavailableReason };

export interface FollowUpHistoryEntry {
  seq: number;
  at?: string;
  /** A display name, "Jira" for a status read back, never an internal id. */
  by: string;
  change: FollowUpChange;
}

export interface FollowUpView {
  followUpId: string;
  description: string;
  ownerName?: string;
  /** Stored for identity; never rendered (feature 031). */
  ownerUserId?: string;
  status: FollowUpStatus;
  source: FollowUpSource;
  createdAt?: string;
  createdBy: string;
  link?: FollowUpLink;
  external?: FollowUpExternal;
  history: FollowUpHistoryEntry[];
  /** The newest timeline seq that touched this follow-up. */
  lastSeq: number;
}

export interface FollowUpCandidate {
  /** `suggestion:<seq>` or `improvement:<id>`. */
  candidateKey: string;
  text: string;
  source: { kind: 'suggestion' | 'improvement'; ref: string };
}

/** What candidate derivation needs from an `Improvement` row. */
export interface ImprovementLike {
  id: string;
  title: string;
  status: string;
}
