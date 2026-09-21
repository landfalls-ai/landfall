// Normalized entity reference — the resolved thing a signal query / incident is
// about, used to scope reads across sources. See contracts/signals-query.md and
// data-model.md (feature 002).
//
// 20260921-112107 (resource identity on every widget, research R1): the kind
// vocabulary is `@landfall/contracts`' `ENTITY_KINDS` and it is OPEN — a
// provider may resolve a kind the list does not name, and nothing on the read
// side flattens it to `unknown` any more. The `(string & {})` member keeps the
// named kinds as editor completions while admitting any token.

import type { KnownEntityKind } from '@landfall/contracts';

/** The kinds of infrastructure entity the signal model can address (named, open). */
export type EntityKind = KnownEntityKind | (string & {});

/**
 * A resolved reference to an entity signals are read for. `relations` carries
 * the best-effort resolved chain (e.g. distribution → origin ALB → service).
 * Deliberately RECURSIVE (the contracts wire shape is one level): two
 * simulation scenarios resolve a chain two deep.
 */
export interface EntityRef {
  kind: EntityKind;
  /** Source identifier: distribution id (`E123`), an ARN, a service name. */
  id: string;
  /** Best-effort resolved related entities (upstream/downstream). */
  relations?: EntityRef[];
}
