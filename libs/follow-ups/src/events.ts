// events.ts: builders for every `followup.*` event (data-model.md). Each
// human-authored payload carries `displayName`, the acting member's name as the
// service resolved it (senior design review finding 7): `appendEvent` stamps a
// name only on human-only types, and these are server-only, so the writer
// stamps its own.
import {
  FOLLOWUP_EVENT_TYPES,
  FOLLOW_UP_DESCRIPTION_MAX,
  type ExternalStatusCategory,
  type ExternalUnavailableReason,
  type FollowUpSource,
  type FollowUpStatus,
} from './types';

export interface BuiltFollowUpEvent {
  type: string;
  payload: Record<string, unknown>;
}

/**
 * A description as stored: control characters other than line breaks and tabs
 * removed, trimmed. Returns `undefined` when nothing is left or it is longer
 * than the bound, so the caller refuses it rather than storing a truncation the
 * member never saw.
 */
export function sanitizeDescription(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '').trim();
  if (!cleaned || cleaned.length > FOLLOW_UP_DESCRIPTION_MAX) return undefined;
  return cleaned;
}

/** The candidate key for a remediation suggestion or a learning-review improvement. */
export function suggestionCandidateKey(seq: number): string {
  return `suggestion:${seq}`;
}
export function improvementCandidateKey(id: string): string {
  return `improvement:${id}`;
}

/** The Jira label every issue created for a follow-up carries (review finding 5). */
export function followUpLabel(followUpId: string): string {
  return `landfall-fu-${followUpId}`;
}

/** The comms idempotency key of one push attempt (research R4, review finding 4). */
export function jiraPushKey(followUpId: string, attempt: number): string {
  return `followup:${followUpId}:jira:${attempt}`;
}
export function jiraPushKeyPrefix(followUpId: string): string {
  return `followup:${followUpId}:jira:`;
}

/** A Jira issue key as Jira mints them: project key, dash, number. */
export const JIRA_ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/;

export function createdEvent(args: {
  followUpId: string;
  description: string;
  ownerUserId?: string;
  ownerName?: string;
  source: FollowUpSource;
  displayName?: string;
}): BuiltFollowUpEvent {
  return {
    type: FOLLOWUP_EVENT_TYPES.created,
    payload: {
      followUpId: args.followUpId,
      description: args.description,
      ...(args.ownerUserId ? { ownerUserId: args.ownerUserId } : {}),
      ...(args.ownerName ? { ownerName: args.ownerName } : {}),
      source: { kind: args.source.kind, ...(args.source.ref ? { ref: args.source.ref } : {}) },
      ...(args.displayName ? { displayName: args.displayName } : {}),
    },
  };
}

export interface FollowUpUpdateFields {
  description?: string;
  /** `null` clears the owner. */
  ownerUserId?: string | null;
  ownerName?: string | null;
  status?: FollowUpStatus;
}

export function updatedEvent(followUpId: string, fields: FollowUpUpdateFields, displayName?: string): BuiltFollowUpEvent {
  return {
    type: FOLLOWUP_EVENT_TYPES.updated,
    payload: {
      followUpId,
      ...(fields.description !== undefined ? { description: fields.description } : {}),
      ...(fields.ownerUserId !== undefined ? { ownerUserId: fields.ownerUserId } : {}),
      ...(fields.ownerName !== undefined ? { ownerName: fields.ownerName } : {}),
      ...(fields.status !== undefined ? { status: fields.status } : {}),
      ...(displayName ? { displayName } : {}),
    },
  };
}

export function candidateDismissedEvent(candidateKey: string, displayName?: string): BuiltFollowUpEvent {
  return { type: FOLLOWUP_EVENT_TYPES.candidateDismissed, payload: { candidateKey, ...(displayName ? { displayName } : {}) } };
}

export function linkedEvent(args: {
  followUpId: string;
  issueKey: string;
  issueUrl: string;
  messageId?: string;
  displayName?: string;
}): BuiltFollowUpEvent {
  return {
    type: FOLLOWUP_EVENT_TYPES.linked,
    payload: {
      followUpId: args.followUpId,
      system: 'jira',
      issueKey: args.issueKey,
      issueUrl: args.issueUrl,
      ...(args.messageId ? { messageId: args.messageId } : {}),
      ...(args.displayName ? { displayName: args.displayName } : {}),
    },
  };
}

export function externalStatusEvent(args: {
  followUpId: string;
  issueKey: string;
  statusName: string;
  statusCategory: ExternalStatusCategory;
  checkedAt: string;
}): BuiltFollowUpEvent {
  return { type: FOLLOWUP_EVENT_TYPES.externalStatus, payload: { ...args } };
}

export function externalUnavailableEvent(args: {
  followUpId: string;
  issueKey: string;
  reason: ExternalUnavailableReason;
  checkedAt: string;
}): BuiltFollowUpEvent {
  return { type: FOLLOWUP_EVENT_TYPES.externalUnavailable, payload: { ...args } };
}
