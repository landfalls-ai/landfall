// redact.ts — the redaction pass itself (Landfall Edge, FR-009; task T018).
//
// WHY AT CAPTURE TIME, NOT PUBLISH TIME. Ported reasoning, and it is the whole
// design: `internal/spool/redact.go` records that redaction has to happen while
// the machine still looks the way it did when the entry was produced, and — more
// importantly — BEFORE the secret is written to disk. A spool entry can sit
// through a crash, a restart and a reboot before it publishes; redacting on the
// way out would mean the raw credential was durably stored in the meantime, in a
// file that outlives the process. FR-014's 7-day local window bounds how long
// that would have been true for.
//
// TWO EARNED BEHAVIOURS ARE PRESERVED HERE, BOTH NON-OBVIOUS.
//
//   1. REFS ARE REDACTED AS WELL AS TEXT. `redact.go`'s `anyRedacted` says why
//      in its own words: *"refs are the easy half to forget: a hand-off's TEXT
//      can be perfectly clean while a ref carries a URL with inline credentials,
//      and checking only the text reports 'nothing was altered' to a responder
//      whose password was just rewritten."* {@link redactCapture} therefore
//      walks every string-valued field, not just the summary.
//
//   2. THE RESPONDER IS TOLD. Redaction never silently rewrites what somebody
//      wrote. The result carries a `redacted` marker and a count, which
//      `CapturedActivitySchema` then carries onto the wire — so an
//      over-aggressive redactor is VISIBLE rather than a mystery about why a
//      teammate's entry reads oddly.
//
// AND ONE INVARIANT THAT IS THE POINT OF THE MODULE: THE REMOVED VALUE IS NEVER
// STORED, RETURNED OR LOGGED. Not in the result, not in an error message, not in
// a diagnostic count keyed by value. `RedactionResult` carries how many values
// were removed and which detectors fired — never what they found. An error
// message that quotes the thing it just refused to publish is a log line
// containing a live credential, which is the failure this module exists to
// prevent (the same reasoning `libs/mcp-gateway/src/redact.ts`'s
// `RedactionViolation` states for itself).
import { ALL_REDACTORS, REDACTION_MARKER, type Redactor } from './redactors';

/** What a redaction pass produced. Carries counts and detector ids; NEVER a
 * removed value. See the module header. */
export interface RedactionResult<T> {
  /** The redacted value, structurally identical to the input. */
  readonly value: T;
  /** Whether anything was altered. Stated rather than inferred from the count,
   * so a reader never has to derive a safety property from a number. */
  readonly redacted: boolean;
  /** How many replacements were made across every field. */
  readonly redactionCount: number;
  /** Which detectors fired, by id. Diagnostics for tuning an over-aggressive
   * rule — the ID of a detector is not a secret; what it matched is. */
  readonly firedRuleIds: readonly string[];
}

interface PassTotals {
  count: number;
  fired: Set<string>;
}

function applyRedactors(input: string, redactors: readonly Redactor[], totals: PassTotals): string {
  let out = input;
  for (const redactor of redactors) {
    // A `g`-flagged RegExp carries `lastIndex` state between calls, and these
    // are module-level singletons shared by every caller. Resetting is not
    // optional: a stale `lastIndex` makes the SECOND call skip the start of the
    // string, so a credential at position 0 would publish. Cheap, and a real
    // bug rather than a theoretical one.
    redactor.pattern.lastIndex = 0;
    const before = out;
    out =
      typeof redactor.replacement === 'string'
        ? out.replace(redactor.pattern, redactor.replacement)
        : out.replace(redactor.pattern, redactor.replacement as (...a: string[]) => string);
    if (out !== before) {
      totals.count += countMarkers(out) - countMarkers(before);
      totals.fired.add(redactor.id);
    }
  }
  return out;
}

function countMarkers(s: string): number {
  let n = 0;
  let at = s.indexOf(REDACTION_MARKER);
  while (at !== -1) {
    n += 1;
    at = s.indexOf(REDACTION_MARKER, at + REDACTION_MARKER.length);
  }
  return n;
}

/**
 * Redact one string. Total: an empty string in is an empty string out, and no
 * input can make this throw.
 */
export function redactText(
  input: string,
  redactors: readonly Redactor[] = ALL_REDACTORS,
): RedactionResult<string> {
  if (!input) {
    return { value: input, redacted: false, redactionCount: 0, firedRuleIds: [] };
  }
  const totals: PassTotals = { count: 0, fired: new Set() };
  const value = applyRedactors(input, redactors, totals);
  return {
    value,
    redacted: value !== input,
    redactionCount: Math.max(0, totals.count),
    firedRuleIds: [...totals.fired].sort(),
  };
}

/** Redact each string in a list, reporting the combined outcome. Present
 * because refs travel as a list and the count must be across ALL of them. */
export function redactAll(
  input: readonly string[],
  redactors: readonly Redactor[] = ALL_REDACTORS,
): RedactionResult<string[]> {
  const totals: PassTotals = { count: 0, fired: new Set() };
  let changed = false;
  const value = input.map((s) => {
    if (!s) return s;
    const out = applyRedactors(s, redactors, totals);
    if (out !== s) changed = true;
    return out;
  });
  return {
    value,
    redacted: changed,
    redactionCount: Math.max(0, totals.count),
    firedRuleIds: [...totals.fired].sort(),
  };
}

/**
 * Redact EVERY string-valued field of an arbitrary JSON-shaped value, at any
 * depth, keys included.
 *
 * This is behaviour (1) from the module header generalized. A capture is not one
 * string: it is a summary, a list of entity hints, and whatever a future field
 * adds. Walking the whole structure means a new field is redacted by default
 * rather than by somebody remembering to add it to a list — the same
 * fail-safe-by-default posture `libs/mcp-gateway/src/redact.ts` takes with its
 * recursive `redactValue`.
 *
 * KEYS ARE REDACTED TOO, and that is deliberate: a map keyed by
 * `AKIA…`-shaped strings puts a credential in a key name, where a value-only
 * walk would never look.
 */
export function redactDeep<T>(
  input: T,
  redactors: readonly Redactor[] = ALL_REDACTORS,
): RedactionResult<T> {
  const totals: PassTotals = { count: 0, fired: new Set() };
  let changed = false;

  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const out = applyRedactors(value, redactors, totals);
      if (out !== value) changed = true;
      return out;
    }
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const key = applyRedactors(k, redactors, totals);
        if (key !== k) changed = true;
        out[key] = walk(v);
      }
      return out;
    }
    return value;
  };

  const value = walk(input) as T;
  return {
    value,
    redacted: changed,
    redactionCount: Math.max(0, totals.count),
    firedRuleIds: [...totals.fired].sort(),
  };
}

/**
 * Does this text still carry a redaction marker? The responder-facing check
 * `redact.go`'s `looksRedacted` performs, kept because the panel renders "N
 * values removed from this entry" off it.
 */
export function containsRedactionMarker(text: string): boolean {
  return text.includes(REDACTION_MARKER);
}

export { REDACTION_MARKER };
