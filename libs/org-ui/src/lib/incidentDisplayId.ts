// Feature 031: the human-readable incident id, web mirror of the server
// formatter (apps/core-api/src/incidents/incident-display-id.ts). The server
// provides `displayId` on the incident state; this is used as a fallback (and
// for surfaces that only carry the number). The raw incident UUID is NEVER
// shown to a user (identity guardrail, feature 024).

/** Formats "{org name} {number}" (e.g. "Acme 42"). Pure; never emits a raw id. */
export function formatIncidentDisplayId(
  orgName: string | null | undefined,
  number: number | null | undefined,
): string {
  const name = String(orgName ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const prefix = name.length > 0 ? name : 'Incident';
  const n = typeof number === 'number' && Number.isInteger(number) ? number : null;
  return n === null ? prefix : `${prefix} ${n}`;
}
