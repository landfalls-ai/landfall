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

/**
 * specs/20261018-ui-overhaul (T026): the tone each level wears, so grey no
 * longer stands in for caution. SEV1 red, SEV2 amber, SEV3 the plain neutral
 * badge, SEV4 dimmed. `Badge`'s `severityTone` reads this table; the names are
 * the `ds-badge--<tone>` class suffixes (`neutral` adds none).
 */
export type SeverityTone = 'danger' | 'warning' | 'neutral' | 'muted';

export const SEVERITY_TONE: Record<IncidentSeverity, SeverityTone> = {
  sev1: 'danger',
  sev2: 'warning',
  sev3: 'neutral',
  sev4: 'muted',
};

/**
 * The level a loose severity string means: "SEV-2", "sev1", "P3", a bare "2",
 * or a plain word ("critical", "high", "major", "minor", "low"). `null` when it
 * means none of them. Callers hand over whatever a trigger or a person typed.
 */
export function severityLevel(severity: string): IncidentSeverity | null {
  const s = severity.trim().toLowerCase();
  const digit = /[1-4]/.exec(s);
  if (digit) return INCIDENT_SEVERITIES[Number(digit[0]) - 1] ?? null;
  if (s.includes('crit')) return 'sev1';
  if (s.includes('high') || s.includes('major')) return 'sev2';
  if (s.includes('medium') || s.includes('minor')) return 'sev3';
  if (s.includes('low')) return 'sev4';
  return null;
}

/**
 * specs/20261018-ui-overhaul (FR-021): one severity order everywhere, SEV1 to
 * SEV4, anything else after them in its original order. Case-insensitive,
 * because projected values arrive as `sev3` and labels as `SEV3`. Home listed
 * its counts as sev3, sev2, sev4 because it used `Object.keys` order.
 */
export function sortBySeverity<T extends string>(values: readonly T[]): T[] {
  const rank = (v: string): number => {
    const i = (INCIDENT_SEVERITIES as readonly string[]).indexOf(v.toLowerCase());
    return i === -1 ? INCIDENT_SEVERITIES.length : i;
  };
  return values
    .map((v, i) => ({ v, i }))
    .sort((a, b) => rank(a.v) - rank(b.v) || a.i - b.i)
    .map(({ v }) => v);
}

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

/**
 * The integrations an alert can open a room from, by the name people know
 * them by. The ids are `incident.triggered.source` (`TRIGGER_PROVIDER_IDS` in
 * `@landfall/contracts`); a source missing here reads as its raw id rather
 * than blank.
 */
const ALERT_SOURCE_NAMES: Record<string, string> = {
  cloudwatch: 'CloudWatch',
  datadog: 'Datadog',
  coralogix: 'Coralogix',
  sentry: 'Sentry',
  pagerduty: 'PagerDuty',
  opsgenie: 'Opsgenie',
  github: 'GitHub',
  alertmanager: 'Alertmanager',
  buzz: 'Buzz',
  grafana: 'Grafana',
  'cortex-xdr': 'Cortex XDR',
};

/**
 * Where a severity proposal came from, as the words after "Proposed SEV2".
 *
 * PR review (2026-09-28): this used to say "from the alert" whatever the
 * source. A proposal is only ever written by Landfall when something opens a
 * room (`severity.proposed` is refused on the public append route), so its
 * source is the room's own `incident.triggered.source`, and not every source
 * is an alert: a room can open from a teammate's local investigation, a
 * heartbeat going quiet, or a vendor's status page. `null` when the room has
 * no trigger source at all, in which case the hover names none.
 */
export function proposalOrigin(source: string | null | undefined): string | null {
  const s = typeof source === 'string' ? source.trim() : '';
  if (!s) return null;
  switch (s) {
    case 'manual':
      return 'when this room was opened by hand';
    case 'edge-investigation':
      return "when a teammate's local investigation opened this room";
    case 'heartbeat':
      return 'when a heartbeat check went quiet';
    case 'vendor-status':
      return "from a vendor's status page";
    case 'remote':
      return 'by an alert from a connected data source';
    default:
      return `by the ${ALERT_SOURCE_NAMES[s] ?? s} alert that opened this room`;
  }
}

/**
 * The chip's hover text: what it means and, for a proposal, where it came
 * from (`source` is the room's `incident.triggered.source`, see
 * {@link proposalOrigin}).
 */
export function severityChipTitle(
  chip: SeverityChip,
  basis?: string | null,
  source?: string | null,
): string {
  if (!chip.proposed) return `Severity ${severityLabel(chip.value)}, set by a person in this room`;
  const origin = proposalOrigin(source);
  const why = basis && basis.trim() ? ` (${basis.trim()})` : '';
  return `Proposed ${severityLabel(chip.value)}${origin ? ` ${origin}` : ''}${why}. Nobody has set a severity yet.`;
}
