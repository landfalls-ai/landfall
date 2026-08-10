// closed-list.ts — the pure core of `list_closed_incidents` (feature 081, US1).
//
// Three responsibilities, all clock-free and I/O-free so every branch is
// unit-testable without a database:
//
//   1. `parseClosedListArgs` — the ONLY producer of a `ClosedListRequest`.
//      Validation happens here, once; the reader trusts what it is handed.
//   2. `deriveClosures` — close time is NOT a column (Incident has none, and
//      adding one is a migration this feature promised not to need); it is
//      folded from the incident's own `status.changed` events, the same source
//      the brief's resolution extraction already reads (research D2).
//   3. `buildClosedList` — archived filtering, window filtering, ordering,
//      the response bound, and the honest more-beyond-bound note (FR-003).
//
// An incident whose status says closed but whose timeline records no closing
// transition (possible for trigger-created incidents, given feature 040's
// title/status folding history) still lists — with `closedAt` absent and a
// fixed note — under the DEFAULT window only. An explicit window excludes it,
// because "inside your window" cannot be honestly claimed without a time.

import { formatElapsed } from './brief';
import { lifecycleOf } from './incident-ref';
import type {
  ClosedIncidentListView,
  ClosedIncidentView,
  ClosedListRequest,
  IncidentLifecycle,
} from './types';

/** Response bound (FR-003). A phone brief is a prompt to go look, not an export. */
export const CLOSED_LIST_LIMIT = 20;
/** Applied when the caller supplies no window at all. */
export const DEFAULT_CLOSED_WINDOW_DAYS = 90;
/** Fixed note when the window is empty. */
export const NO_CLOSED_MESSAGE = 'No closed incidents in this window.';
/** Fixed closure note when the timeline records no closing transition. */
export const CLOSE_TIME_NOT_RECORDED = 'close time not recorded';
/** Fixed note when candidates exceeded the bound. */
export const MORE_BEYOND_BOUND_NOTE =
  `Showing the most recent ${CLOSED_LIST_LIMIT} closed incidents — more exist; narrow the time window to see a specific period.`;

/** Fixed note for an empty (or failed — indistinguishable, FR-010) topic query. */
export const NOTHING_ON_RECORD_MESSAGE = 'Nothing on record for this topic.';
/** Fixed refusal for memory reads under an incident-scoped grant (research D5). */
export const INCIDENT_SCOPED_MEMORY_REFUSAL =
  'not permitted: this connection is scoped to one incident';

/** Fixed validation refusals — one text per rule, never interpolated. */
export const INVALID_DAYS_MESSAGE =
  'invalid arguments: days must be an integer between 1 and 365';
export const INVALID_RANGE_MESSAGE =
  'invalid arguments: from/to must be ISO date-times with from not after to';
export const INVALID_WINDOW_MIX_MESSAGE =
  'invalid arguments: provide either days or an explicit from/to range, not both';
export const INVALID_INCLUDE_ARCHIVED_MESSAGE =
  'invalid arguments: includeArchived must be true or false';
export const INVALID_TOPIC_MESSAGE =
  'invalid arguments: topic must be between 2 and 200 characters';

const MS_PER_DAY = 86_400_000;

// ---------------------------------------------------------------------------
// 1. Argument parsing — the only producer of ClosedListRequest
// ---------------------------------------------------------------------------

export type ClosedListArgsResult =
  | { ok: true; request: ClosedListRequest }
  | { ok: false; error: string };

/**
 * Validate `list_closed_incidents` arguments against the injected clock.
 * `days` and an explicit `from`/`to` range are mutually exclusive; the default
 * window is the last {@link DEFAULT_CLOSED_WINDOW_DAYS} days.
 */
export function parseClosedListArgs(args: unknown, nowIso: string): ClosedListArgsResult {
  const a = args && typeof args === 'object' && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
  const nowMs = Date.parse(nowIso);

  const includeArchivedRaw = a['includeArchived'];
  if (includeArchivedRaw !== undefined && typeof includeArchivedRaw !== 'boolean') {
    return { ok: false, error: INVALID_INCLUDE_ARCHIVED_MESSAGE };
  }
  const includeArchived = includeArchivedRaw === true;

  const hasDays = a['days'] !== undefined;
  const hasFrom = a['from'] !== undefined;
  const hasTo = a['to'] !== undefined;

  if (hasDays && (hasFrom || hasTo)) return { ok: false, error: INVALID_WINDOW_MIX_MESSAGE };

  if (hasDays) {
    const days = a['days'];
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 365) {
      return { ok: false, error: INVALID_DAYS_MESSAGE };
    }
    return {
      ok: true,
      request: {
        window: { days },
        fromMs: nowMs - days * MS_PER_DAY,
        toMs: nowMs,
        explicit: true,
        includeArchived,
      },
    };
  }

  if (hasFrom || hasTo) {
    const from = a['from'];
    const to = a['to'];
    const fromMs = from === undefined ? 0 : typeof from === 'string' ? Date.parse(from) : NaN;
    const toMs = to === undefined ? nowMs : typeof to === 'string' ? Date.parse(to) : NaN;
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs > toMs) {
      return { ok: false, error: INVALID_RANGE_MESSAGE };
    }
    return {
      ok: true,
      request: {
        window: {
          ...(typeof from === 'string' ? { from } : {}),
          ...(typeof to === 'string' ? { to } : {}),
        },
        fromMs,
        toMs,
        explicit: true,
        includeArchived,
      },
    };
  }

  return {
    ok: true,
    request: {
      window: { days: DEFAULT_CLOSED_WINDOW_DAYS },
      fromMs: nowMs - DEFAULT_CLOSED_WINDOW_DAYS * MS_PER_DAY,
      toMs: nowMs,
      explicit: false,
      includeArchived,
    },
  };
}

/** `query_org_memory`'s one argument, validated to a bounded plain string. */
export function parseTopicArg(args: unknown): { ok: true; topic: string } | { ok: false; error: string } {
  const a = args && typeof args === 'object' && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
  const raw = a['topic'];
  const topic = typeof raw === 'string' ? raw.trim() : '';
  if (topic.length < 2 || topic.length > 200) return { ok: false, error: INVALID_TOPIC_MESSAGE };
  return { ok: true, topic };
}

// ---------------------------------------------------------------------------
// 2. Close-time derivation from status.changed events
// ---------------------------------------------------------------------------

/** One `status.changed` event, as the caller extracts it from the timeline. */
export interface ClosureEvent {
  incidentId: string;
  occurredAt: string | null;
  /** The event payload's `status` — free text. */
  status: string;
  /** The payload's reason/note/summary, already picked by the caller; may be ''. */
  how: string;
}

export interface Closure {
  closedAt: string;
  closureNote: string;
}

/**
 * The latest closing transition per incident. An event "closes" when its
 * payload status maps to a non-ongoing lifecycle under the SAME `lifecycleOf`
 * vocabulary the rest of the connector uses — one classifier, everywhere.
 * Order-independent: the latest `occurredAt` wins, however events arrive.
 */
export function deriveClosures(events: readonly ClosureEvent[]): Map<string, Closure> {
  const out = new Map<string, Closure>();
  const latest = new Map<string, string>();
  for (const e of events) {
    if (lifecycleOf(e.status) === 'ongoing') continue;
    const at = e.occurredAt ?? '';
    if (at === '') continue;
    const prev = latest.get(e.incidentId);
    if (prev !== undefined && prev >= at) continue;
    latest.set(e.incidentId, at);
    out.set(e.incidentId, {
      closedAt: at,
      closureNote: oneLine(e.how) || 'The incident was closed out in the war room.',
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 3. List assembly — filter, order, bound
// ---------------------------------------------------------------------------

/** A candidate row the reader fetched. `incidentId` exists only for the closure
 * join — {@link buildClosedList} never copies it into the view. */
export interface ClosedCandidateRow {
  incidentId: string;
  displayId: string;
  title: string;
  lifecycle: Exclude<IncidentLifecycle, 'ongoing'>;
  severity?: string | null;
  /** ISO — Incident.createdAt. */
  startedAt: string;
}

export function buildClosedList(
  rows: readonly ClosedCandidateRow[],
  closures: ReadonlyMap<string, Closure>,
  request: ClosedListRequest,
  /** True when the reader's over-fetch hit its own bound — more rows may exist
   * beyond what was even considered, so the note must show regardless. */
  rowsTruncated: boolean,
): ClosedIncidentListView {
  const views: ClosedIncidentView[] = [];
  for (const r of rows) {
    if (r.lifecycle === 'archived' && !request.includeArchived) continue;
    const closure = closures.get(r.incidentId);
    if (closure) {
      const t = Date.parse(closure.closedAt);
      if (!Number.isFinite(t) || t < request.fromMs || t > request.toMs) continue;
    } else if (request.explicit) {
      // No recorded close time: honest under the default window only.
      continue;
    }
    views.push({
      incident: r.displayId,
      title: r.title,
      lifecycle: r.lifecycle,
      ...(r.severity ? { severity: r.severity } : {}),
      startedAt: r.startedAt,
      ...(closure
        ? {
            closedAt: closure.closedAt,
            duration: formatElapsed(r.startedAt, closure.closedAt),
            closureNote: closure.closureNote,
          }
        : { closureNote: CLOSE_TIME_NOT_RECORDED }),
    });
  }

  // Newest close first; unrecorded closes last, then by display id for a
  // deterministic total order.
  views.sort((a, b) => {
    const ka = a.closedAt ?? '';
    const kb = b.closedAt ?? '';
    if (ka !== kb) return ka === '' ? 1 : kb === '' ? -1 : kb.localeCompare(ka);
    return a.incident.localeCompare(b.incident);
  });

  const bounded = views.slice(0, CLOSED_LIST_LIMIT);
  const more = rowsTruncated || views.length > CLOSED_LIST_LIMIT;

  return {
    incidents: bounded,
    window: request.window,
    ...(more ? { moreBeyondBound: true as const, note: MORE_BEYOND_BOUND_NOTE } : {}),
    ...(bounded.length === 0 && !more ? { note: NO_CLOSED_MESSAGE } : {}),
  };
}

/** Bounded single-line text, same discipline as the brief's own claims. */
function oneLine(s: string, max = 240): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}
