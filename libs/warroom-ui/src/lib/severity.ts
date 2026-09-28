// severity.ts — 2026-09-28 (room copy and declare). The four severities a
// person can declare an incident at or set it to, and what the room header's
// severity chip says. Kept here rather than imported from @landfall/contracts
// (this lib stays free of the server's zod schemas); the values are the same
// `sev1`..`sev4` the contracts' `INCIDENT_SEVERITIES` and every trigger's
// `severity.proposed` use.

export const INCIDENT_SEVERITIES = ['sev1', 'sev2', 'sev3', 'sev4'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

export function isIncidentSeverity(value: unknown): value is IncidentSeverity {
  return typeof value === 'string' && (INCIDENT_SEVERITIES as readonly string[]).includes(value);
}

/** One plain word per level, shown next to the level in pickers. */
export const SEVERITY_HINT: Record<IncidentSeverity, string> = {
  sev1: 'Critical',
  sev2: 'Major',
  sev3: 'Minor',
  sev4: 'Low',
};

/** "SEV2", the way the header and the incident list already print it. */
export function severityLabel(severity: string): string {
  return severity.toUpperCase();
}

/**
 * What the header's severity chip shows. The severity of record (a person set
 * it, at declare time or with `severity.changed`) wins. Without one, a
 * trigger's proposal shows AS a proposal, never as the decided value (a
 * proposal is not a decision). `null` when there is neither.
 */
export interface SeverityChip {
  value: string;
  proposed: boolean;
}

export function severityChip(
  decided: string | null | undefined,
  proposed: string | null | undefined,
): SeverityChip | null {
  if (decided) return { value: decided, proposed: false };
  if (proposed) return { value: proposed, proposed: true };
  return null;
}

/** The chip's hover text: what it means and, for a proposal, where it came from. */
export function severityChipTitle(chip: SeverityChip, basis?: string | null): string {
  if (!chip.proposed) return `Severity ${severityLabel(chip.value)}, set by a person in this room`;
  const from = basis && basis.trim() ? ` (${basis.trim()})` : '';
  return `Proposed ${severityLabel(chip.value)} from the alert${from}. Nobody has set a severity yet.`;
}
