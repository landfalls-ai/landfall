// isDirectedAddress.ts — 20260822-beacon-core-loop-hardening (Story 4).
//
// A DUPLICATE of `apps/core-api/src/diagnosis/reaction-policy.ts`'s
// `isDirectedAddress`/`isIncidentOpen` — NOT a `@landfall/contracts` import.
// research.md R4 (corrected 2026-08-20, M1): `apps/web` deliberately never
// imports server-side `@landfall/*` packages (see `apps/web/src/widgets/types.ts`'s
// own header for why, and `apps/web/src/api/slo.ts`/`orgSignin.ts`'s matching
// comments) — there is no Vite alias for `@landfall/contracts`, so that import
// would fail at build/run time despite typechecking cleanly against
// `tsconfig.base.json`'s path mapping. Given how small and stable this
// predicate already is (unit-tested, feature-complete on the backend), a
// deliberate, sync-tested duplicate is lower risk than adding a Vite alias
// that would pull the whole `@landfall/contracts` surface (the generated API
// client + every zod DTO) into the browser bundle for one 4-line function.
//
// KEEP IN SYNC WITH `reaction-policy.ts`'s `isDirectedAddress`/`isIncidentOpen`
// — `messageRenderers.test.tsx` mirrors `reaction-policy.spec.ts`'s own test
// cases so a future edit to one that isn't mirrored in the other fails a test,
// not just silently drifts.

/** Mirrors `reaction-policy.ts`'s `isDirectedAddress` exactly. */
export function isDirectedAddress(text: string, mention = '@agent'): boolean {
  const t = String(text ?? '').trim();
  if (!t) return false;
  if (t.toLowerCase().includes(mention.toLowerCase())) return true;
  // 2026-09-29: the room tells people to "Mention @Beacon to ask", and its
  // mention picker inserts "@Beacon", so that is an address too, wherever it
  // appears, alongside the configured mention and a leading "Beacon,".
  if (/(^|[^\w@])@beacon\b/i.test(t)) return true;
  return /^beacon\s*[:,]?\s+/i.test(t) || /^beacon$/i.test(t);
}

/**
 * Mirrors `reaction-policy.ts`'s `isIncidentOpen`, further consolidated
 * (research.md R4) with `incident-events.ts`'s `TERMINAL_INCIDENT_STATUSES`
 * and `WarRoomPage.tsx`'s own `archived` check — the three independent
 * status-terminality definitions the senior review found across the codebase.
 * "Open" here means none of resolved/closed/archived.
 */
export function isIncidentOpen(status: string | null | undefined): boolean {
  const s = String(status ?? 'open').toLowerCase();
  return s !== 'closed' && s !== 'resolved' && s !== 'archived';
}
