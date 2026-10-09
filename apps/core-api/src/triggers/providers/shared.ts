// providers/shared.ts — the helpers every `TriggerProvider` implementation in
// this directory shares (pluggable-core US4, research.md R17). Moved VERBATIM
// out of `../normalize.ts` (the field readers, the epoch-magnitude timestamp
// parser, the canonical-JSON content hash) and `../resolve.ts` (the hint-based
// entity resolver every source shares). Nothing here is provider-specific;
// nothing here does I/O.

import { createHash } from 'node:crypto';
import type { EntityRef, NormalizedTrigger, Severity } from '@landfall/triggers';

/** Reads a string field from an unknown record, or `undefined`. */
export function str(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  return typeof v === 'string' ? v : undefined;
}

/** Narrows an unknown value to a plain object record. */
export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Epoch-unit boundaries. See {@link fromEpoch} for why these work. */
const EPOCH_SECONDS_MAX = 1e11;
const EPOCH_MILLIS_MAX = 1e14;
const EPOCH_MICROS_MAX = 1e17;

/**
 * One timestamp value — number, numeric string, or ISO string — as an ISO-8601
 * instant, or `undefined` if it is not one.
 */
export function toIsoInstant(value: unknown): string | undefined {
  if (typeof value === 'number') return fromEpoch(value);

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;

    // A numeric string is an epoch value that survived JSON as text — same
    // magnitude rules apply. Checked before `Date.parse`, which would read
    // "1499783377974000" as a year rather than an instant.
    if (/^-?\d+$/.test(trimmed)) return fromEpoch(Number(trimmed));

    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
  }

  return undefined;
}

/**
 * An epoch number in whichever unit its magnitude implies.
 *
 * WHY THE UNIT IS DETECTED AND NOT ASSUMED (originally for Opsgenie's epoch-
 * MICROSECONDS payload, reused by Sentry's float epoch-seconds and Buzz's
 * unix seconds): picking one divisor would stamp a timestamp wrong by three
 * or six orders of magnitude and nothing downstream would notice, because a
 * wrong timestamp is still a valid string. For any instant between 1973 and
 * 2286 the four encodings occupy four disjoint ranges, so the size of the
 * number IS its unit.
 */
export function fromEpoch(value: number): string | undefined {
  if (!Number.isFinite(value) || value <= 0) return undefined;

  const millis =
    value < EPOCH_SECONDS_MAX
      ? value * 1000
      : value < EPOCH_MILLIS_MAX
        ? value
        : value < EPOCH_MICROS_MAX
          ? value / 1000
          : value / 1_000_000;

  const date = new Date(Math.round(millis));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Stable SHA-256 over a canonical JSON rendering (sorted keys). */
export function contentHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    return `{${Object.keys(rec)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

// --- Entity resolution (feature 002, T016) -----------------------------------

/** Parsed `key:value` hint. */
interface Hint {
  key: string;
  value: string;
}

/** CloudFront distribution hint keys (case-insensitive). */
const DISTRIBUTION_KEYS = ['distributionid', 'distribution_id', 'distribution'];
/** ALB / target-group hint keys. */
const ALB_KEYS = ['targetgroup', 'target_group', 'alb', 'loadbalancer'];
/** Service hint keys. */
const SERVICE_KEYS = ['service', 'servicename', 'ecs_service'];

function parseHints(entityHints: string[]): Hint[] {
  const hints: Hint[] = [];
  for (const raw of entityHints) {
    const idx = raw.indexOf(':');
    if (idx === -1) {
      continue;
    }
    const key = raw.slice(0, idx).trim().toLowerCase();
    const value = raw.slice(idx + 1).trim();
    if (key && value) {
      hints.push({ key, value });
    }
  }
  return hints;
}

/** First hint value whose key matches one of `keys`, or `undefined`. */
function findHint(hints: Hint[], keys: string[]): string | undefined {
  return hints.find((h) => keys.includes(h.key))?.value;
}

/**
 * Resolve the entity the incident is about. Prefers a CloudFront distribution
 * (attaching the origin ALB → service chain when present), then an ALB target
 * group, then a service, and finally an `unknown` entity keyed off the title.
 *
 * Shared by every provider: each one's `normalize` emits the `service:<name>`
 * hint form this reads (the convention every normalizer since feature 002 has
 * used), so no resolution rule ever had to learn a provider's name.
 */
export function resolveEntityFromHints(trigger: NormalizedTrigger): EntityRef {
  const hints = parseHints(trigger.entityHints);

  const distribution = findHint(hints, DISTRIBUTION_KEYS);
  const alb = findHint(hints, ALB_KEYS);
  const service = findHint(hints, SERVICE_KEYS);

  if (distribution) {
    const relations: Array<{ kind: string; id: string }> = [];
    if (alb) {
      relations.push({ kind: 'alb_target_group', id: alb });
    }
    if (service) {
      relations.push({ kind: 'service', id: service });
    }
    return {
      kind: 'cloudfront_distribution',
      id: distribution,
      ...(relations.length > 0 ? { relations } : {}),
    };
  }

  if (alb) {
    return {
      kind: 'alb_target_group',
      id: alb,
      ...(service ? { relations: [{ kind: 'service', id: service }] } : {}),
    };
  }

  if (service) {
    return { kind: 'service', id: service };
  }

  return { kind: 'unknown', id: trigger.title };
}

/**
 * 20260921-112107 (research R1, FR-003). Whether a resolved entity is the
 * title placeholder {@link resolveEntityFromHints} falls back to when a trigger
 * carries no usable hint — `{ kind: 'unknown', id: trigger.title }`. The
 * placeholder stays non-null on the resolution (eight dereferences in
 * `triggers.service.ts` and four provider contract assertions pin it), so the
 * decision "did a REAL entity come out of this trigger" is made here, once,
 * and recorded as `TriggerResolution.entityDerived` rather than on the entity
 * object itself. A title can never form an `entityKey`.
 */
export function isTitlePlaceholder(entity: EntityRef, trigger: NormalizedTrigger): boolean {
  return entity.kind === 'unknown' && entity.id === trigger.title;
}

/** `'hint'` when the entity came from a hint, `'title'` when it is the title placeholder. */
export function entityDerivation(entity: EntityRef, trigger: NormalizedTrigger): 'hint' | 'title' {
  return isTitlePlaceholder(entity, trigger) ? 'title' : 'hint';
}

/**
 * The canonical `SEV-n` vocabulary the `@landfall/triggers` mappers speak
 * (`pdSeverity`, `coralogixSeverity`, …) → the timeline's `sevn`. Vocabulary
 * translation only; the mapping tables stay where they are, so the pure
 * fixture-tested mapper and the resolution path can never disagree.
 */
export function toTimelineSeverity(mapped: { severity: string; basis: string }): Severity {
  return {
    severity: mapped.severity.toLowerCase().replace('-', ''),
    basis: mapped.basis,
  };
}

/** `n` bytes as `body-parser` spells a limit (`512kb`, `1mb`). */
export function bodyLimitLabel(bytes: number): string {
  if (bytes % (1024 * 1024) === 0) return `${bytes / (1024 * 1024)}mb`;
  return `${Math.ceil(bytes / 1024)}kb`;
}
