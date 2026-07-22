// Transient shapes for the trigger gateway (feature 002, US1). These are not
// persisted — a trigger is normalized, resolved to an entity + proposed
// severity, and then seeded onto the incident timeline. See data-model.md.

import type { TriggerSource } from '@landfall/contracts';

/**
 * A Datadog webhook, a CloudWatch-alarm (SNS) payload, or a manual trigger,
 * parsed into one shape before entity/severity resolution (data-model.md).
 */
export interface NormalizedTrigger {
  source: TriggerSource;
  title: string;
  /** RFC3339 instant the underlying condition occurred. */
  occurredAt: string;
  /** Raw identifiers from the payload (distribution id, ARNs, tags/dimensions). */
  entityHints: string[];
  /** Thresholds/priority signals that drive the proposed severity. */
  severityHints: {
    priority?: string;
    state?: string;
    metric?: string;
    threshold?: number;
  };
  /** A short human summary of the trigger (for the timeline payload). */
  rawSummary: string;
  /** The original payload, retained for provenance. */
  rawPayload: Record<string, unknown>;
}

/** A resolved entity reference with its best-effort upstream/downstream chain. */
export interface ResolvedEntity {
  kind: string;
  id: string;
  relations?: Array<{ kind: string; id: string }>;
}

/** The deterministic resolution of a normalized trigger. */
export interface TriggerResolution {
  entity: ResolvedEntity;
  /** `sev1`..`sev4`. */
  proposedSeverity: string;
  /** Which payload fields/thresholds drove the severity (provenance). */
  severityBasis: string;
}
