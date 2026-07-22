// Normalized entity reference — the resolved thing a signal query / incident is
// about, used to scope reads across sources. See contracts/signals-query.md and
// data-model.md (feature 002).

/** The kinds of infrastructure entity the signal model can address. */
export type EntityKind =
  | 'cloudfront_distribution'
  | 'alb_target_group'
  | 'service'
  | 'unknown';

/**
 * A resolved reference to an entity signals are read for. `relations` carries
 * the best-effort resolved chain (e.g. distribution → origin ALB → service).
 */
export interface EntityRef {
  kind: EntityKind;
  /** Source identifier: distribution id (`E123`), an ARN, a service name. */
  id: string;
  /** Best-effort resolved related entities (upstream/downstream). */
  relations?: EntityRef[];
}
