// incident-category.ts — feature 639-incident-classification (epic #639,
// stories #642/#643). The checked-in vocabulary of incident "color" plus the
// ONE source → category mapping (FR-001/FR-002/FR-003/FR-014).
//
// NOTE on the read-model shape: `IncidentState.category`/`IncidentView.category`
// (apps/core-api) are typed `string | null`, NOT `IncidentCategory | null` —
// deliberately mirroring `status`/`severity`/`stage`'s existing open-string
// read-model shape (see incident-events.ts). `IncidentCategory` here is the
// closed, checked-in vocabulary used to BUILD suggestions (the mapping table
// below) and to label KNOWN values in the UI; it is not a promise that every
// value ever stored in `category` belongs to it — a value from a future
// release's wider enum must still fold through and render (as its own raw
// string) rather than erroring. See contracts/incident-category-read-contract.md
// §1 for the consumer-facing statement of this rule.
//
// Import-cycle note (nit N5, resolved by construction): this file imports
// `TriggerSource` from `./trigger-events` as a TYPE ONLY (`import type`).
// `./trigger-events`'s own `CategorySuggestedPayloadSchema` deliberately
// types `category` as `z.string()` rather than importing `IncidentCategorySchema`
// from here (see that schema's doc comment) specifically so this stays a
// ONE-DIRECTION import, not a cycle: `./trigger-events` never imports
// anything from this file. If a future edit ever does make `trigger-events.ts`
// import a VALUE from here, re-derive this note — a value-level cycle would
// need the `import type` on this side to stay type-only for safety, since a
// circular VALUE import can break depending on evaluation order.
import { z } from 'zod';
import type { TriggerSource } from './trigger-events';

/**
 * Extensible, checked-in vocabulary — NOT a hardcoded boolean (epic #639's
 * own text: "the shape should not assume exactly two values forever"). A
 * later feature MAY append a new value here without a breaking change (see
 * the published read contract's additive-only rule).
 */
export const INCIDENT_CATEGORIES = ['security', 'infra', 'app'] as const;
export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number];
export const IncidentCategorySchema = z.enum(INCIDENT_CATEGORIES);

/**
 * source → category, the ONE checked-in mapping (FR-002/FR-003). Absent key
 * means "no reliable signal" — NEVER default-fill a key to guess (FR-004).
 * Adding a newly-registered `TriggerSource`'s classification requires exactly
 * one new line here (SC-005) — no other file changes.
 *
 * Deliberately still incomplete for security sources as of this feature: no
 * GuardDuty/Security Hub/WAF `TriggerSource` exists yet (epic #627), nor does
 * CrowdStrike Falcon (epic #630). Cortex XDR (epic #641) added its line as
 * part of 641-cortex-xdr-integration. Each remaining epic is expected to add
 * both a new `TRIGGER_SOURCES` literal (in `trigger-sources.ts`) and its own
 * line here (typically → `'security'`) as part of its own scope — see
 * research.md Decision 3.
 */
export const TRIGGER_SOURCE_CATEGORY_MAP: Partial<Record<TriggerSource, IncidentCategory>> = {
  sentry: 'app',
  cloudwatch: 'infra',
  datadog: 'infra',
  coralogix: 'infra',
  grafana: 'infra',
  // 641-cortex-xdr-integration (epic #641): a security-telemetry vendor —
  // every Cortex XDR-sourced incident is auto-suggested `security`.
  'cortex-xdr': 'security',
  // pagerduty, opsgenie, github, alertmanager, buzz, remote, manual,
  // edge-investigation: deliberately absent — generic relays, a
  // source-control signal, a chat/remote passthrough, or an internal/human
  // source, none of which carries a reliable signal about the underlying
  // alert's true nature (research.md Decision 3).
};

/** Returns the mapped category, or `null` if the source has no entry. Never
 * throws on an unrecognized string — a future `TriggerSource` this map
 * hasn't caught up to yet is exactly the "no reliable signal" case. */
export function suggestCategoryForSource(source: TriggerSource | string): IncidentCategory | null {
  return (TRIGGER_SOURCE_CATEGORY_MAP as Record<string, IncidentCategory>)[source] ?? null;
}
