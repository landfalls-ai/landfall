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
import { resolveEntityFromHints } from './providers/shared';
import { defaultTriggerProviderRegistry } from './registry';

/** Deterministically resolve a normalized trigger into entity + severity. */
export function resolveTrigger(trigger: NormalizedTrigger): TriggerResolution {
  if (trigger.source === 'manual') {
    const { priority } = trigger.severityHints;
    const entity = resolveEntityFromHints(trigger);
    if (priority && /^sev[1-4]$/.test(priority)) {
      return { entity, proposedSeverity: priority, severityBasis: `manual severity=${priority}` };
    }
    return { entity, proposedSeverity: 'sev3', severityBasis: 'manual default' };
  }

  // Story #192, task #235. A declared local investigation is the weakest signal
  // that reaches this function: nobody has said anything is broken, only that a
  // person reached for production. `sev4` is the honest floor, and it is also
  // the SAFE one — a provisional incident that opened itself at `sev3` would sit
  // in the incident list looking exactly like a real one that a human triaged.
  if (trigger.source === 'edge-investigation') {
    return {
      entity: resolveEntityFromHints(trigger),
      proposedSeverity: 'sev4',
      severityBasis: `edge-investigation declared (provisional, unconfirmed)`,
    };
  }

  // A source the registry does not know is the legacy `cloudwatch` default —
  // the arm every pre-registry source fell through to. Reachable only for a
  // hand-built trigger, never for one a registered provider produced.
  const provider = defaultTriggerProviderRegistry().get(trigger.source) ?? cloudwatchProvider;
  const entity = provider.resolveEntity(trigger);
  const { severity, basis } = provider.severity(trigger);
  return { entity, proposedSeverity: severity, severityBasis: basis };
}
