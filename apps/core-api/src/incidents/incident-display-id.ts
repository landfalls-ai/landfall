// Feature 031: the human-readable incident id.
//
// The id shown to users is "{organization name} {per-org number}" (e.g.
// "Acme 42"). It is a pure projection of the org's CURRENT name + the incident's
// STABLE number; on an org rename the prefix changes while the number does not.
// The raw incident UUID is NEVER part of it and never shown to a user
// (Principle II / feature 024 identity guardrail).

/**
 * Formats an incident's human-readable id. Pure and deterministic.
 *
 * - Trims the org name; collapses internal whitespace so the id stays on one
 *   line even for a messy org name.
 * - Falls back to "Incident" as the prefix when the org name is missing/blank
 *   (never emits an empty prefix, never a raw id).
 * - When `number` is not a finite integer, returns just the prefix rather than
 *   inventing a number.
 */
export function formatIncidentDisplayId(
  orgName: string | null | undefined,
  number: number | null | undefined,
): string {
  const name = String(orgName ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const prefix = name.length > 0 ? name : 'Incident';
  const n =
    typeof number === 'number' && Number.isInteger(number) ? number : null;
  return n === null ? prefix : `${prefix} ${n}`;
}
