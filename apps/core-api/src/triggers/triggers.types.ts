// Transient shapes for the trigger gateway (feature 002, US1). These are not
// persisted — a trigger is normalized, resolved to an entity + proposed
// severity, and then seeded onto the incident timeline. See data-model.md.

import type { NormalizedTrigger, EntityRef } from '@landfall/triggers';

/**
 * A Datadog webhook, a CloudWatch-alarm (SNS) payload, or a manual trigger,
 * parsed into one shape before entity/severity resolution (data-model.md).
 *
 * Since pluggable-core US4 (research.md R17) the shape itself is declared in
 * `@landfall/triggers` (`libs/triggers/src/provider.ts`), next to the
 * `TriggerProvider` port whose `normalize()` produces it; it is re-exported
 * here, unchanged, so every existing import keeps resolving.
 */
export type { NormalizedTrigger };

/**
 * An Opsgenie action webhook delivery, mapped (story #207, task #383).
 *
 * WHY THIS IS NOT A {@link NormalizedTrigger}: an Opsgenie delivery carries two
 * facts a `NormalizedTrigger` has no field for, and both are the ones the
 * controller dispatches on — WHICH action Opsgenie is reporting, and WHICH
 * Opsgenie alert it concerns. Only a `Create` becomes a trigger at all; an
 * `Acknowledge`/`Close` appends to an already-linked incident, and anything else
 * is accepted and ignored. Returning a bare `NormalizedTrigger` would therefore
 * throw away the routing information before the router ever sees it.
 *
 * The remaining fields are deliberately the `CanonicalTrigger` vocabulary from
 * `@landfall/triggers` (`entity`/`severity`/`signal`/`raw`, `SEV-1`..`SEV-3`)
 * rather than the timeline's (`entityHints`/`severityHints`, `sev1`..`sev4`).
 * Those two vocabularies genuinely disagree today — see the note on
 * `TriggerSourceSchema` in `libs/contracts/src/trigger-events.ts`; reconciling
 * them is story #320's job. This type does NOT extend `CanonicalTrigger`,
 * because that interface's own `source` union has no `opsgenie` member and
 * widening it is exactly the reconciliation #320 owns.
 */
export interface NormalizedOpsgenieAction {
  /**
   * `payload.action`, VERBATIM — not trimmed, cased or validated here.
   *
   * Opsgenie ships more action values than the three this feature acts on, and
   * can add more without telling us. Interpreting the string here would mean
   * this pure function deciding what is "unrecognized", when the accept-and-
   * ignore policy belongs to the controller. Missing/non-string becomes `''`,
   * which no dispatch arm matches, so it takes the same no-op path.
   */
  action: string;
  /** `payload.alert.alertId` — the `OpsgenieAlertLink` key. `''` when absent. */
  opsgenieAlertId: string;
  /** `payload.alert.message`. */
  title: string;
  /** Affected entity: first usable tag, else `alert.source`, else `unknown`. */
  entity: string;
  /** `SEV-1`..`SEV-3`, bucketed from `alert.priority` (`P1`..`P5`). */
  severity: string;
  /** `alert.source` — what raised the alert. */
  signal: string;
  /** When Landfall received the delivery (caller-supplied; never read here). */
  receivedAt: string;
  /**
   * When the action occurred, as an ISO-8601 string — Opsgenie's own timestamp
   * when the payload carries one, else {@link receivedAt}.
   *
   * This is the field `OpsgenieAlertActionPayload.actionAt` is built from, and
   * the reason it matters is de-duplication: a REDELIVERY of one action carries
   * the same Opsgenie timestamp, so `(opsgenieAlertId, actionAt)` distinguishes
   * "acknowledged twice" from "one acknowledgement delivered twice". Receipt
   * time cannot do that — it differs on every delivery.
   *
   * Always read this together with {@link actionAtSource}, which says whether
   * the value has that property.
   */
  actionAt: string;
  /**
   * Where {@link actionAt} came from, and therefore whether it is stable across
   * redeliveries.
   *
   * `'opsgenie'` — a timestamp was present in the payload. Stable: the same
   * action redelivered produces the same value, so it is usable as a dedup key.
   *
   * `'receipt'` — the payload carried NO usable timestamp, so `actionAt` fell
   * back to receipt time. NOT stable: every redelivery produces a different
   * value, and any dedup keyed on it will admit duplicates.
   *
   * WHY THIS FIELD EXISTS AT ALL, rather than silently falling back. The
   * fallback is unavoidable — `actionAt` is required and the payload may not
   * carry one — but a silent fallback produces a value that LOOKS like a dedup
   * key and is not one. A caller that must not admit duplicates can read this
   * and choose; a caller that just wants a timestamp can ignore it.
   */
  actionAtSource: 'opsgenie' | 'receipt';
  /**
   * `payload.username`, else `payload.alert.username` (195-paging-sync, senior
   * design review finding M6) — Opsgenie's free-text requester-attribution
   * field, echoed back verbatim on the action webhook from whatever `user`
   * value the acting call's request body set. Used to recognize a
   * self-authored echo of Landfall's own write
   * (`@landfall/integrations`'s `OPSGENIE_WRITEBACK_ACTOR`) — never note-marker-
   * based (Opsgenie's inbound dispatch never handles `AddNote` in the first
   * place, so a note-marker suppresses nothing real) and never a real-account
   * requirement (Opsgenie does not validate this field against one).
   * `undefined` when the payload carries neither.
   */
  actor?: string;
  /** The untrusted payload, byte-for-byte as received (constitution IV). */
  raw: Record<string, unknown>;
}

/**
 * A resolved entity reference with its best-effort upstream/downstream chain.
 * 20260921-112107: the `@landfall/contracts` `EntityRef` (`kind`, `id`,
 * optional `label`, one-level `relations`) — the same alias `@landfall/triggers`
 * exports, so a provider's `resolveEntity` and this resolution agree by type.
 */
export type ResolvedEntity = EntityRef;

/** The deterministic resolution of a normalized trigger. */
export interface TriggerResolution {
  entity: ResolvedEntity;
  /**
   * 20260921-112107 (research R1, FR-003). Where `entity` came from: a real
   * hint (`'hint'`) or the `{ kind: 'unknown', id: title }` placeholder
   * `resolveEntityFromHints` falls back to (`'title'`). Kept OFF the entity
   * object so `entity` keeps its exact shape for every `toEqual` on it. Only a
   * `'hint'` entity is written in full with an `entityKey` on
   * `incident.triggered`; a title placeholder never reaches a resource page.
   */
  entityDerived: 'hint' | 'title';
  /** `sev1`..`sev4`. */
  proposedSeverity: string;
  /** Which payload fields/thresholds drove the severity (provenance). */
  severityBasis: string;
}
