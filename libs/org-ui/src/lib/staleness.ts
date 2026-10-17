// staleness: how long an organization-level read counts as current.
//
// These are the reads that back the home page and change slowly: org metrics,
// SLO definitions, improvements, what the second brain knows. The query client's
// own default is deliberately short (the war room is live), so each of these
// says so itself. Mutations that change one invalidate its exact key.
export const ORG_READ_STALE_MS = 30_000;

/** The "happening now" list: slow enough to dedupe a remount, fast enough to show a new incident. */
export const OPEN_INCIDENTS_STALE_MS = 15_000;
