// incident-ref.ts — how a human names an incident, and how the connector
// resolves it (feature 042, FR-030/FR-031/FR-032; research D9).
//
// A manager on a phone types "Acme 42", or "42", or "the checkout thing". They
// never type a UUID, and the connector never shows them one. This module is the
// pure half of that: parsing a reference into a QUERY the reader can answer with
// a targeted, indexed, tenant-filtered lookup, and ranking the rows it returns.
//
// THE RULE THAT MATTERS: when a reference matches more than one incident, the
// answer is a DISAMBIGUATION LIST, never a guess (SC-018). A guess here produces
// a confident, fluent, entirely wrong brief about the wrong outage — which is
// the single worst thing this feature could do.
//
// The second rule: a reference that matches nothing produces an answer that is
// IDENTICAL whether or not the incident exists in some other organization
// (FR-011), so the connector is not an enumeration oracle.

import type {
  DisambiguationEntry,
  IncidentCandidate,
  IncidentLifecycle,
  IncidentQuery,
  IncidentResolution,
} from './types';

/**
 * Coarse lifecycle from an incident's free-text status. ONE classifier for the
 * whole connector — the reader's listings, the closed-list fold and reference
 * resolution all read this. Honest: a status mentioning archived (feature 036's
 * demo archive — the fix for the archived-as-ongoing defect, feature 081 FR-004),
 * closed or resolved is reported as such; everything else is ongoing.
 */
export function lifecycleOf(status: string | null): IncidentLifecycle {
  const s = (status ?? 'open').toLowerCase();
  if (s.includes('archived')) return 'archived';
  if (s.includes('closed')) return 'closed';
  if (s.includes('resolved')) return 'resolved';
  return 'ongoing';
}

/** Upper bound on how many candidates a lookup may return (bounded reads). */
export const MAX_CANDIDATES = 25;
/** Upper bound on how many candidates a disambiguation list shows a human. */
export const MAX_DISAMBIGUATION = 10;

/** Collapse whitespace and lowercase, for case/space-insensitive comparison. */
function norm(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Parse a raw reference into a query.
 *
 *   `"Acme 42"` → displayId      (prefix + number)
 *   `"42"`      → number
 *   `"#42"`     → number
 *   `"checkout"`→ phrase
 *   absent      → omitted
 *
 * A UUID-shaped input is deliberately NOT special-cased into an id lookup: raw
 * identifiers are not an accepted way to name an incident (FR-030). It falls
 * through to `phrase`, which will not match a title, and therefore produces the
 * same `not-found` answer as any other unknown reference.
 */
export function parseIncidentReference(raw: string | undefined | null): IncidentQuery {
  if (raw === undefined || raw === null) return { kind: 'omitted' };
  const trimmed = String(raw).replace(/\s+/g, ' ').trim();
  if (trimmed === '') return { kind: 'omitted' };

  // A bare number, optionally with a leading '#'.
  const bare = /^#?(\d{1,9})$/.exec(trimmed);
  if (bare) return { kind: 'number', number: Number(bare[1]) };

  // `{prefix} {number}` — the human-readable id (feature 031).
  const display = /^(.+?)\s+#?(\d{1,9})$/.exec(trimmed);
  if (display) {
    return { kind: 'displayId', prefix: display[1].trim(), number: Number(display[2]) };
  }

  return { kind: 'phrase', phrase: trimmed };
}

function entryOf(c: IncidentCandidate): DisambiguationEntry {
  return { incident: c.ref.displayId, title: c.ref.title, lifecycle: c.lifecycle };
}

/** Ongoing first, then by number descending — a stable, deterministic order. */
function rank(a: IncidentCandidate, b: IncidentCandidate): number {
  const ao = a.lifecycle === 'ongoing' ? 0 : 1;
  const bo = b.lifecycle === 'ongoing' ? 0 : 1;
  if (ao !== bo) return ao - bo;
  return b.ref.number - a.ref.number;
}

/**
 * Turn a query plus the reader's candidate rows into a resolution.
 *
 * Pure: the caller supplies the rows, so every branch is unit-testable without a
 * database. The reader is responsible only for the tenant filter and the index.
 */
export function resolveIncidentReference(
  query: IncidentQuery,
  candidates: readonly IncidentCandidate[],
): IncidentResolution {
  const rows = [...candidates].sort(rank);

  if (query.kind === 'omitted') {
    const ongoing = rows.filter((c) => c.lifecycle === 'ongoing');
    if (ongoing.length === 0) return { kind: 'no-ongoing' };
    // Exactly one ongoing ⇒ answer about it, and SAY which one (FR-032).
    if (ongoing.length === 1) return { kind: 'one', incident: ongoing[0], assumed: true };
    return { kind: 'choose', candidates: ongoing.slice(0, MAX_DISAMBIGUATION).map(entryOf) };
  }

  let matches: IncidentCandidate[];

  if (query.kind === 'number') {
    matches = rows.filter((c) => c.ref.number === query.number);
  } else if (query.kind === 'displayId') {
    const wanted = norm(`${query.prefix} ${query.number}`);
    matches = rows.filter((c) => norm(c.ref.displayId) === wanted);
    // A prefix that does not match the organization's name is still a usable
    // reference if the number is unambiguous — a manager may remember "42" and
    // mistype the org. The number is the identifying part.
    if (matches.length === 0) matches = rows.filter((c) => c.ref.number === query.number);
  } else {
    const needle = norm(query.phrase);
    const exact = rows.filter((c) => norm(c.ref.displayId) === needle);
    matches = exact.length > 0 ? exact : rows.filter((c) => norm(c.ref.title).includes(needle));
    // Prefer ongoing when a phrase matches both ongoing and closed incidents:
    // a manager asking about "checkout" during an outage means the live one.
    const ongoing = matches.filter((c) => c.lifecycle === 'ongoing');
    if (ongoing.length === 1) matches = ongoing;
  }

  if (matches.length === 0) return { kind: 'not-found' };
  if (matches.length === 1) return { kind: 'one', incident: matches[0] };
  return { kind: 'ambiguous', candidates: matches.slice(0, MAX_DISAMBIGUATION).map(entryOf) };
}

/**
 * The message for a resolution that did not produce exactly one incident. Fixed
 * text; `not-found` is deliberately identical whether the incident exists in
 * another organization or nowhere at all (FR-011).
 */
export const NOT_FOUND_MESSAGE = 'incident not found';
export const NO_ONGOING_MESSAGE = 'No ongoing incidents.';
export const CHOOSE_MESSAGE =
  'More than one incident is ongoing. Which one did you mean? (Ask again naming the incident.)';
export const AMBIGUOUS_MESSAGE =
  'That reference matches more than one incident. Which one did you mean?';
