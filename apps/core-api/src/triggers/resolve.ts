// Entity + proposed-severity resolution (feature 002, T016) — since
// pluggable-core US4 (research.md R17) a dispatch over the `TriggerProvider`
// registry rather than an eleven-arm `if (trigger.source === …)` chain.
//
// WHY THE CHAIN HAD TO GO. Every arm it grew was added after the same live
// bug: a new source with no arm fell through to the `cloudwatch` default and
// was stamped `basis: "cloudwatch state=ALARM"` — false provenance, on a
// timeline whose whole contract is that nothing is unsourced (Constitution
// IV). The comments in the old file count seven repetitions. With `severity()`
// a REQUIRED member of `TriggerProvider`, a provider without a severity rule
// does not typecheck, so the eighth cannot happen.
//
// What stays here: the two sources that are a PERSON rather than a provider
// (`manual`, `edge-investigation`), and the legacy fallback for a trigger whose
// source no provider claims (kept so an old timeline replays exactly as it was
// written). Pure + deterministic — no I/O.

import type { NormalizedTrigger, TriggerResolution } from './triggers.types';
import { cloudwatchProvider } from './providers/cloudwatch.provider';
import { entityDerivation, resolveEntityFromHints } from './providers/shared';
import { defaultTriggerProviderRegistry } from './registry';

/** Deterministically resolve a normalized trigger into entity + severity. */
export function resolveTrigger(trigger: NormalizedTrigger): TriggerResolution {
  if (trigger.source === 'manual') {
    const { priority } = trigger.severityHints;
    const entity = resolveEntityFromHints(trigger);
    const entityDerived = entityDerivation(entity, trigger);
    if (priority && /^sev[1-4]$/.test(priority)) {
      return { entity, entityDerived, proposedSeverity: priority, severityBasis: `manual severity=${priority}` };
    }
    return { entity, entityDerived, proposedSeverity: 'sev3', severityBasis: 'manual default' };
  }

  // Story #192, task #235. A declared local investigation is the weakest signal
  // that reaches this function: nobody has said anything is broken, only that a
  // person reached for production. `sev4` is the honest floor, and it is also
  // the SAFE one — a provisional incident that opened itself at `sev3` would sit
  // in the incident list looking exactly like a real one that a human triaged.
  if (trigger.source === 'edge-investigation') {
    const entity = resolveEntityFromHints(trigger);
    return {
      entity,
      entityDerived: entityDerivation(entity, trigger),
      proposedSeverity: 'sev4',
      severityBasis: `edge-investigation declared (provisional, unconfirmed)`,
    };
  }

  // specs/20260825-vendor-status-watch. A THIRD if-arm, not a `TriggerProvider` registry entry:
  // like `manual`/`edge-investigation` above, the vendor-status watch poller has no `auth` mode
  // (it is a background poller, not a webhook caller), so it cannot satisfy `TriggerProvider`'s
  // required `auth` field.
  //
  // N1 (senior design review): reads `severityHints.priority` — set by the poller to the
  // matched advisory's own `impact` — NEVER a nonexistent `trigger.payload.impact`
  // (`NormalizedTrigger` has no `payload` field, only `rawPayload`/`severityHints`).
  //
  // The entity is resolved DIRECTLY from `entityHints[0]` (the matched `architecture_element_id`
  // the poller's matcher already determined), not through `resolveEntityFromHints` — that helper
  // infers an entity from ARN/distribution-id-shaped hints, which does not apply here: the entity
  // is already known from the match, not inferred from the trigger's raw payload.
  if (trigger.source === 'vendor-status') {
    const impact = trigger.severityHints.priority; // 'critical' | 'major' | 'minor' | 'none'
    const bySeverity: Record<string, string> = {
      critical: 'sev1',
      major: 'sev2',
      minor: 'sev3',
      none: 'sev4',
    };
    const proposedSeverity = bySeverity[impact ?? ''] ?? 'sev3';
    return {
      entity: { kind: 'external_dependency', id: trigger.entityHints[0] ?? '' },
      // Resolved from the match itself, never from the title (20260921-112107).
      entityDerived: 'hint',
      proposedSeverity,
      severityBasis: `vendor-status impact=${impact ?? 'unknown'}`,
    };
  }

  // specs/067-heartbeat-sweep (senior design review M1, real provenance-corruption bug). A
  // FOURTH if-arm, not a `TriggerProvider` registry entry: like `vendor-status` above,
  // `HeartbeatSweepJob` has no `auth` mode (it is a background sweep, not a webhook caller), so it
  // cannot satisfy `TriggerProvider`'s required `auth` field.
  //
  // WITHOUT THIS ARM: 'heartbeat' has no registered `TriggerProvider` (INTERNAL_TRIGGER_SOURCES
  // members never do) and no explicit arm above, so it would fall straight through to the legacy
  // `cloudwatchProvider` default below — stamping every heartbeat-silence incident's
  // `severity.proposed` with FALSE `basis: "cloudwatch state=…"` provenance, exactly the bug this
  // file's own header comment documents happening seven times before the registry existed. There
  // is NO generic free-text fallback arm in this file for an unregistered internal source — an
  // earlier draft of this feature's data-model.md incorrectly assumed one existed.
  //
  // Entity resolved DIRECTLY from `entityHints[0]` (the heartbeat id the sweep/ping path already
  // knows), NOT via `resolveEntityFromHints` — that helper infers an entity from ARN/distribution-
  // id-shaped hints in a raw payload, which does not apply here: the "entity" IS the heartbeat
  // itself, mirroring the `vendor-status` arm's identical reasoning.
  if (trigger.source === 'heartbeat') {
    return {
      entity: { kind: 'heartbeat', id: trigger.entityHints[0] ?? '' },
      // The heartbeat IS the entity; never a title placeholder (20260921-112107).
      entityDerived: 'hint',
      proposedSeverity: 'sev3',
      severityBasis: "heartbeat silence (dead-man's-switch, no independent severity signal)",
    };
  }

  // A source the registry does not know is the legacy `cloudwatch` default —
  // the arm every pre-registry source fell through to. Reachable only for a
  // hand-built trigger, never for one a registered provider produced.
  const provider = defaultTriggerProviderRegistry().get(trigger.source) ?? cloudwatchProvider;
  const entity = provider.resolveEntity(trigger);
  const { severity, basis } = provider.severity(trigger);
  // Every registered provider's `resolveEntity` is `resolveEntityFromHints`
  // (or wraps it), so the title-placeholder check applies uniformly here.
  return { entity, entityDerived: entityDerivation(entity, trigger), proposedSeverity: severity, severityBasis: basis };
}
