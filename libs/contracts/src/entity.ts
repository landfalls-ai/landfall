// entity.ts — feature 20260921-112107 (resource identity on every widget, research R1).
//
// ONE entity shape for the whole platform. Three used to exist: a closed
// four-member union in `libs/signals`, a stringly one in `libs/triggers`, and
// a `{kind, id}` wire schema here that dropped the relation chain. This is the
// source of truth the other two now alias. The kind vocabulary is NAMED but
// OPEN: a provider may resolve a kind not listed here and nothing flattens it
// to `unknown` on the way to the timeline.
import { z } from 'zod';

/** The named kinds. Open: `EntityRefSchema.kind` accepts any lower-case token. */
export const ENTITY_KINDS = [
  'service',
  'host',
  'pod',
  'container',
  'cloudfront_distribution',
  'alb_target_group',
  'load_balancer',
  'log_group',
  'metric_namespace',
  'database',
  'cache',
  'queue',
  'table',
  'bucket',
  'function',
  'repo',
  'external_dependency',
  'heartbeat',
  'vendor',
  'unknown',
] as const;
export type KnownEntityKind = (typeof ENTITY_KINDS)[number];

export const ENTITY_KIND_PATTERN = /^[a-z][a-z0-9_]*$/;

export const EntityRelationSchema = z
  .object({
    kind: z.string().min(1).max(40).regex(ENTITY_KIND_PATTERN),
    id: z.string().min(1).max(512),
  })
  .strict();

export const EntityRefSchema = z
  .object({
    kind: z.string().min(1).max(40).regex(ENTITY_KIND_PATTERN),
    id: z.string().min(1).max(512),
    /** A human label when the provider has one (a distribution's comment, a service's display name). */
    label: z.string().max(200).optional(),
    /** Best-effort related entities (upstream/downstream), one level. */
    relations: z.array(EntityRelationSchema).max(20).optional(),
  })
  .strict();
export type EntityRef = z.infer<typeof EntityRefSchema>;

/** The canonical key every surface computes the same way: `<kind>:<id>` (kind lower-case, id trimmed). */
export function entityKey(ref: { kind: string; id: string }): string {
  return `${ref.kind.toLowerCase()}:${ref.id.trim()}`;
}

/** The inverse of {@link entityKey}; null when either side is empty or the kind is not a token. */
export function parseEntityKey(key: string): { kind: string; id: string } | null {
  const i = key.indexOf(':');
  if (i <= 0) return null;
  const kind = key.slice(0, i);
  const id = key.slice(i + 1).trim();
  // The same bounds `EntityRefSchema` enforces, so a key that parses always
  // builds a ref that validates: a caller must never reach a later `.parse()`
  // with a key this function accepted.
  if (!ENTITY_KIND_PATTERN.test(kind) || kind.length > 40) return null;
  if (!id || id.length > 512) return null;
  return { kind, id };
}

/** Whether a kind is one of the named ones (for labels and icons; not a validity check). */
export function isKnownEntityKind(kind: string): kind is KnownEntityKind {
  return (ENTITY_KINDS as readonly string[]).includes(kind);
}
