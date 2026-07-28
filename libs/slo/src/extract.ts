// extract.ts — resolves an SLO Definition's caller-supplied good/bad field paths
// against a signal's RAW, un-normalized response shape (feature 032 Clarifications:
// the platform does not normalize provider payloads — see libs/signals/src/model/raw.ts
// — so the mapping lives on the SLO Definition, not a new normalization layer).
import type { WindowSample } from './types';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Resolve a dot-path (with `[]` array-flatten segments, e.g. `Datapoints[].SampleCount`)
 * against an arbitrary raw payload, returning every numeric leaf reached. */
function resolveNumbers(value: unknown, segments: string[]): number[] {
  if (segments.length === 0) {
    return typeof value === 'number' && Number.isFinite(value) ? [value] : [];
  }
  const [head, ...rest] = segments;
  const isArraySegment = head.endsWith('[]');
  const key = isArraySegment ? head.slice(0, -2) : head;

  const next = isRecord(value) ? value[key] : undefined;

  if (isArraySegment) {
    if (!Array.isArray(next)) return [];
    return next.flatMap((item) => resolveNumbers(item, rest));
  }
  return resolveNumbers(next, rest);
}

/** Sum every numeric leaf reached by `fieldPath` in `raw`. Missing/non-numeric
 * data resolves to an empty sum (0) — the caller (burn-rate.ts) treats a
 * `total` of 0 as indeterminate, never as "zero errors observed." */
export function sumField(raw: unknown, fieldPath: string): number {
  const segments = fieldPath.split('.').filter((s) => s.length > 0);
  return resolveNumbers(raw, segments).reduce((a, b) => a + b, 0);
}

/**
 * Turn one signal `RawResult`-shaped read into a {@link WindowSample} using an
 * SLO Definition's `totalCountPath`/`badCountPath`. Returns `null` when the
 * read itself was partial/unavailable — the caller is responsible for marking
 * the resulting window/result `stale`/indeterminate rather than fabricating a
 * sample from a failed read.
 */
export function extractWindowSample(
  read: { raw: unknown; partial?: boolean },
  totalCountPath: string,
  badCountPath: string,
): WindowSample | null {
  if (read.partial) return null;
  return {
    total: sumField(read.raw, totalCountPath),
    bad: sumField(read.raw, badCountPath),
  };
}
