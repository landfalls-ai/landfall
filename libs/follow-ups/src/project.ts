// project.ts: the pure fold of an incident's `followup.*` events into its
// follow-ups (data-model.md "FollowUpView"). Latest-wins per field in seq order.
//
// Rules:
//  - a done status read back from Jira marks the follow-up done, attributed to
//    Jira, but only while it is open or in progress: a dropped follow-up stays
//    dropped (senior design review finding 15);
//  - a later human update can set any status, so it can reopen either;
//  - a follow-up links to at most one issue: the first `followup.linked` wins;
//  - `followup.external_unavailable` keeps the last known status and marks it.
import {
  FOLLOWUP_EVENT_TYPES,
  FOLLOW_UP_STATUSES,
  type ExternalStatusCategory,
  type ExternalUnavailableReason,
  type FollowUpEvent,
  type FollowUpSourceKind,
  type FollowUpStatus,
  type FollowUpView,
} from './types';

const STATUSES = new Set<string>(FOLLOW_UP_STATUSES);
const SOURCE_KINDS = new Set<string>(['manual', 'suggestion', 'improvement']);
const CATEGORIES = new Set<string>(['new', 'indeterminate', 'done']);
const UNAVAILABLE = new Set<string>(['not-found', 'forbidden', 'unauthorized']);

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
const actorName = (p: Record<string, unknown>): string => str(p['displayName'])?.trim() ?? 'Someone';

export function sortBySeq<T extends { seq?: number }>(events: readonly T[]): T[] {
  return [...events].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}

/** Every follow-up of an incident, in creation order. */
export function projectFollowUps(events: readonly FollowUpEvent[]): FollowUpView[] {
  const byId = new Map<string, FollowUpView>();
  for (const e of sortBySeq(events)) {
    const p = e.payload ?? {};
    const seq = e.seq ?? 0;
    const at = e.occurredAt;
    switch (e.type) {
      case FOLLOWUP_EVENT_TYPES.created: {
        const id = str(p['followUpId']);
        const description = str(p['description']);
        if (!id || !description || byId.has(id)) break;
        const src = (p['source'] ?? {}) as Record<string, unknown>;
        const kind = SOURCE_KINDS.has(String(src['kind'])) ? (src['kind'] as FollowUpSourceKind) : 'manual';
        const by = actorName(p);
        byId.set(id, {
          followUpId: id,
          description,
          ...(str(p['ownerName']) ? { ownerName: str(p['ownerName']) } : {}),
          ...(str(p['ownerUserId']) ? { ownerUserId: str(p['ownerUserId']) } : {}),
          status: 'open',
          source: { kind, ...(str(src['ref']) ? { ref: str(src['ref']) } : {}) },
          ...(at ? { createdAt: at } : {}),
          createdBy: by,
          history: [{ seq, at, by, change: { kind: 'created' } }],
          lastSeq: seq,
        });
        break;
      }
      case FOLLOWUP_EVENT_TYPES.updated: {
        const v = byId.get(String(p['followUpId'] ?? ''));
        if (!v) break;
        const by = actorName(p);
        const description = str(p['description']);
        if (description && description !== v.description) {
          v.description = description;
          v.history.push({ seq, at, by, change: { kind: 'description' } });
        }
        if ('ownerUserId' in p || 'ownerName' in p) {
          const ownerName = str(p['ownerName']);
          const ownerUserId = str(p['ownerUserId']);
          if (ownerName) v.ownerName = ownerName;
          else delete v.ownerName;
          if (ownerUserId) v.ownerUserId = ownerUserId;
          else delete v.ownerUserId;
          v.history.push({ seq, at, by, change: { kind: 'owner', ...(ownerName ? { ownerName } : {}) } });
        }
        const status = String(p['status'] ?? '');
        if (STATUSES.has(status) && status !== v.status) {
          v.status = status as FollowUpStatus;
          v.history.push({ seq, at, by, change: { kind: 'status', status: v.status } });
        }
        v.lastSeq = seq;
        break;
      }
      case FOLLOWUP_EVENT_TYPES.linked: {
        const v = byId.get(String(p['followUpId'] ?? ''));
        const issueKey = str(p['issueKey']);
        const issueUrl = str(p['issueUrl']);
        if (!v || v.link || !issueKey || !issueUrl) break;
        const by = e.actorType === 'system' ? 'Landfall' : actorName(p);
        v.link = { system: 'jira', issueKey, issueUrl, linkedBy: by };
        v.history.push({ seq, at, by, change: { kind: 'linked', issueKey } });
        v.lastSeq = seq;
        break;
      }
      case FOLLOWUP_EVENT_TYPES.externalStatus: {
        const v = byId.get(String(p['followUpId'] ?? ''));
        const statusName = str(p['statusName']);
        const category = String(p['statusCategory'] ?? '');
        if (!v || !statusName || !CATEGORIES.has(category)) break;
        const statusCategory = category as ExternalStatusCategory;
        v.external = { statusName, statusCategory, checkedAt: str(p['checkedAt']) ?? at ?? '' };
        v.history.push({ seq, at, by: 'Jira', change: { kind: 'external-status', statusName, statusCategory } });
        if (statusCategory === 'done' && (v.status === 'open' || v.status === 'in-progress')) {
          v.status = 'done';
          v.history.push({ seq, at, by: 'Jira', change: { kind: 'status', status: 'done' } });
        }
        v.lastSeq = seq;
        break;
      }
      case FOLLOWUP_EVENT_TYPES.externalUnavailable: {
        const v = byId.get(String(p['followUpId'] ?? ''));
        const reason = String(p['reason'] ?? '');
        if (!v || !UNAVAILABLE.has(reason)) break;
        v.external = {
          ...(v.external ?? {}),
          checkedAt: str(p['checkedAt']) ?? at ?? v.external?.checkedAt ?? '',
          unavailable: reason as ExternalUnavailableReason,
        };
        v.history.push({ seq, at, by: 'Jira', change: { kind: 'external-unavailable', reason: reason as ExternalUnavailableReason } });
        v.lastSeq = seq;
        break;
      }
      default:
        break;
    }
  }
  return [...byId.values()];
}

/** The candidate keys a member dismissed on this incident. */
export function dismissedCandidateKeys(events: readonly FollowUpEvent[]): Set<string> {
  const keys = new Set<string>();
  for (const e of events) {
    if (e.type !== FOLLOWUP_EVENT_TYPES.candidateDismissed) continue;
    const key = str((e.payload ?? {})['candidateKey']);
    if (key) keys.add(key);
  }
  return keys;
}
