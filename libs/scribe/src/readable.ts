// readable.ts — the words a reader sees in the post-incident record
// (2026-09-28 readable record).
//
// The record's timeline used to print `#seq`, a raw entry kind
// (`edge-finding`, `remediation-applied-externally`) and, for every responder's
// entries, their raw user id. Established findings printed `#<seq>`, a raw
// claim class and a raw ISO timestamp. This module holds the plain wording
// both presentations share: the fold stamps each timeline entry's description
// from it, and the Markdown export formats times and classes with it. The web
// page cannot import it at runtime (`@landfall/scribe` is a type-only
// dependency of the browser packages), so it reads the description the fold
// already stamped and keeps its own copy of the four class labels, pinned by
// both specs.
//
// Pure and deterministic: nothing here reads the clock or the locale.

import { GENERIC_TIMELINE_DESCRIPTION, UNNAMED_ACTOR } from './types';

/**
 * The plain description of each timeline entry family the fold produces,
 * written to follow the actor's name ("Dana shared a finding"). An entry whose
 * description depends on the event itself (a status change names the status,
 * an admission its noun) is described where it is built; these are the
 * defaults, and {@link describeTimelineKind} falls back to
 * {@link GENERIC_TIMELINE_DESCRIPTION} for anything else, never to the kind.
 */
export const TIMELINE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  finding: 'shared a finding',
  hypothesis: 'raised a hypothesis',
  'edge-finding': 'shared a finding',
  'edge-query': 'ran a query',
  'edge-hypothesis': 'raised a hypothesis',
  'edge-widget': 'built a widget',
  'edge-action.proposed': 'suggested a fix',
  'widget-built': 'built a widget',
  'claim-corroborated': 'corroborated a finding',
  'claim-contested': 'disputed a finding',
  'claim-admitted': 'admitted a finding',
  'status-changed': 'changed the incident status',
  'artifact-shared': 'shared a file',
  // Landfall suggests and a person applies outside it (suggest-only
  // remediation), so both rows say so in these words.
  'remediation-suggested': 'suggested a fix',
  'remediation-applied-externally': 'recorded a suggestion as applied outside Landfall',
  'remediation-executed': 'recorded a fix as run',
  'remediation-failed': 'recorded a fix as failed',
  'alert-repeated': 'notified again',
  'alert-recovered': 'reported the alert recovered',
  // Declaring the incident and setting its severity of record are a person's
  // acts (both human-only on the server); the severity row is worded where it
  // is built, from the severity it names.
  'incident-declared': 'declared the incident',
  'severity-changed': 'changed the severity',
};

/** The default description for an entry kind; never the kind itself. */
export function describeTimelineKind(kind: string | undefined): string {
  return (kind && TIMELINE_DESCRIPTIONS[kind]) || GENERIC_TIMELINE_DESCRIPTION;
}

/** The statuses the product reads as "done" (the metrics fold's vocabulary). */
const RESOLVED_STATUS = /^(resolved|closed|mitigated|recovered|done)$/i;

/**
 * A status change in words, matching the war room's own system line
 * (`messageRenderers.tsx`): "marked the incident resolved", "reopened the
 * incident", "set the status to investigating".
 */
export function describeStatusChange(status: string): string {
  const s = status.trim().toLowerCase();
  if (!s) return TIMELINE_DESCRIPTIONS['status-changed'];
  if (RESOLVED_STATUS.test(s)) return `marked the incident ${s}`;
  if (s === 'open') return 'reopened the incident';
  if (s === 'archived') return 'archived the incident';
  return `set the status to ${s}`;
}

/**
 * A severity as the war room and this record's header print it: `sev2` reads
 * `SEV2` (`severityLabel` in `@landfall/warroom-ui`, which this package cannot
 * import). Empty for nothing.
 */
export function severityLabel(severity: unknown): string {
  return typeof severity === 'string' ? severity.trim().toUpperCase() : '';
}

/**
 * A severity change in words, matching the war room's own system line:
 * "set the severity to SEV1", with "(was SEV2)" when the event says what it
 * replaced and that differs.
 */
export function describeSeverityChange(severity: string, previous?: unknown): string {
  const now = severityLabel(severity);
  if (!now) return TIMELINE_DESCRIPTIONS['severity-changed'];
  const was = severityLabel(previous);
  return was && was !== now ? `set the severity to ${now} (was ${was})` : `set the severity to ${now}`;
}

/**
 * What a declaration names, as the row's text: "Checkout 5xx (SEV2)", the
 * title alone, or the severity alone. Empty when it named neither.
 */
export function declarationText(title: unknown, severity: unknown): string {
  const t = typeof title === 'string' ? title.trim() : '';
  const sev = severityLabel(severity);
  if (t && sev) return `${t} (${sev})`;
  return t || sev;
}

/** An alert source as people know it; the raw value for one not listed yet. */
const ALERT_SOURCE_NAMES: Readonly<Record<string, string>> = {
  datadog: 'Datadog',
  cloudwatch: 'AWS CloudWatch',
  pagerduty: 'PagerDuty',
  opsgenie: 'Opsgenie',
  coralogix: 'Coralogix',
  sentry: 'Sentry',
  alertmanager: 'Alertmanager',
  grafana: 'Grafana',
};

export function alertSourceName(source: string): string {
  const key = source.trim();
  return ALERT_SOURCE_NAMES[key.toLowerCase()] ?? key;
}

/** A claim's class as a reader says it. The web page keeps the same four. */
const CLAIM_CLASS_LABELS: Readonly<Record<string, string>> = {
  observation: 'Observation',
  correlation: 'Correlation',
  causal: 'Causal claim',
  directive: 'Directive',
};

export function claimClassLabel(claimClass: string | undefined): string {
  const key = (claimClass ?? '').trim().toLowerCase();
  if (!key) return 'Finding';
  return CLAIM_CLASS_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * A timestamp for the exported file: `2026-07-23 10:00 UTC`.
 *
 * UTC and fixed, not the reader's zone, because the export is a pure function
 * of the draft (the same draft renders the same bytes) and the file travels to
 * people in other zones. Empty for a missing or unparseable value, so a
 * renderer omits the time rather than printing something that is not one.
 */
export function recordTime(iso: string | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/**
 * A person's name as the record prints it: trimmed, and a bare email address
 * reads as its local part ("dana@acme.com" reads "dana"). Anything else is
 * returned as it is, trimmed; a missing or non-string value is empty.
 *
 * Why: the server names one member two ways. It stamps `chat.message` and the
 * human-only events (`status.changed`, `remediation.applied-externally`,
 * `chat.reaction`) with `displayName || email`, the FULL address, while an
 * edge join, contribution, claim or vote carries `displayName || the email's
 * local part`. A member with no profile name therefore read as "dana" on one
 * row and "dana@acme.com" on the next, in the page and in the exported file
 * shared into the room. Every name `buildPostmortem` reads out of a payload
 * itself (its name index, timeline rows, participants, the remediation ledger,
 * pins, on-call, voice) passes through here, so one person reads as one name.
 * The sections other libs build (main context, decisions, ownership, shared
 * files) read claim, vote, line and artifact actors, which the server already
 * stamps with the local part. Same rule as the war room's `friendlyName`
 * (`libs/warroom-ui/src/warroom/messageRenderers.tsx`), which this package
 * cannot import: a value with whitespace is a name, not an address.
 */
export function readerName(name: unknown): string {
  if (typeof name !== 'string') return '';
  const t = name.trim();
  const at = t.indexOf('@');
  return at > 0 && !/\s/.test(t) ? t.slice(0, at) : t;
}

/**
 * Who acted, as one phrase: "Dana Ops (Claude Code)", "Beacon", or
 * "a teammate" when nobody named them. Never an id: the inputs are the
 * reader-facing fields only.
 */
export function actorLine(who: { actorName?: string; agentLabel?: string } | undefined): string {
  const name = who?.actorName?.trim() || UNNAMED_ACTOR;
  const label = who?.agentLabel?.trim();
  return label && label !== name ? `${name} (${label})` : name;
}

/** Same as {@link actorLine}, for a widget's builder. */
export function builderLine(w: { builtBy?: string; agentLabel?: string }): string {
  return actorLine({ actorName: w.builtBy, agentLabel: w.agentLabel });
}

/** A widget's state, when it is not simply built. */
export function widgetStatusNote(status: string): string {
  switch (status) {
    case 'no-data':
      return 'no data';
    case 'failed':
      return 'failed to build';
    case 'requested':
      return 'not finished';
    default:
      return '';
  }
}

