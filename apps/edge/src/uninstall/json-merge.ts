// json-merge.ts — the non-destructive JSON read/compare/write core every
// journaled config write and every reversal goes through (Landfall Edge T134).
//
// A TypeScript port of `external/landfall-cli/internal/install/jsonmerge.go`
// (which was itself a port of the deleted `src/install/json-merge.mjs` — any
// reading that assumes `.mjs` sources is planning against an implementation
// commit `5e698b4` removed). The behaviours below are ported deliberately, one
// by one, rather than re-derived; each of them has already cost this
// organization a real bug.
//
// ⚠️ THE ONE RULE THAT GOVERNS THIS ENTIRE FILE, carried over verbatim: these
// are configuration files Landfall does not own the schema of. Every value read
// from disk stays a plain object/array from the moment it is parsed to the
// moment it is written back — never narrowed into a typed shape anywhere in this
// path, because an unknown key that survives a typed round trip is a key
// silently deleted from somebody else's config.
//
// ⚠️ THE 2-SPACE + TRAILING-NEWLINE OUTPUT RULE IS LOAD-BEARING, NOT COSMETIC.
// SC-010 is measured by hashing a file before install and after uninstall. If
// this writer's output shape differed from the CLI's by one byte, an
// install→uninstall round trip over a file both tools touch would report a
// Landfall-caused byte delta that nobody actually caused. `JSON.stringify(data,
// null, 2) + '\n'` is the exact shape `jsonmerge.go`'s encoder produces
// (`SetIndent("", "  ")` + `Encode`'s single trailing newline), and it is the
// shape this file must keep producing.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** A decoded-JSON value. Deliberately structural rather than an interface with
 * known keys — see the file header. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** Install-plan actions (ported names). */
export const ACTION_WRITE = 'write';
export const ACTION_ALREADY_INSTALLED = 'already-installed';
export const ACTION_CONFLICT = 'conflict';
export const ACTION_CONFIGURED = 'configured';

/** Uninstall-plan actions (ported names — and FR-045's report vocabulary comes
 * from exactly this set; see `report.ts`). */
export const ACTION_NOT_INSTALLED = 'not-installed';
export const ACTION_REMOVE = 'remove';
export const ACTION_LEFT_IN_PLACE = 'left-in-place';
export const ACTION_REMOVED = 'removed';

/**
 * Thrown when an existing config file cannot be parsed.
 *
 * Such a file is NEVER overwritten and NEVER treated as empty: the only safe
 * response to "there is something here and I do not understand it" is to report
 * it. Ported from `UnparseableConfigError`, and it matters more here than it did
 * in the CLI — Edge's uninstaller runs unattended from an MDM script, so the
 * difference between "reported `failed`" and "silently rewrote the file" is the
 * difference between a support ticket and a destroyed developer config.
 */
export class UnparseableConfigError extends Error {
  readonly path: string;

  constructor(path: string, cause: unknown) {
    super(`${path} exists but could not be parsed as JSON: ${String(cause)}`);
    this.name = 'UnparseableConfigError';
    this.path = path;
    // Assigned rather than declared as a parameter property: `cause` is already
    // a member of `Error` in this lib target, and shadowing it with a parameter
    // property is a compile error.
    this.cause = cause;
  }
}

/**
 * Parse `path`, treating BOTH a missing file and a file whose contents are
 * empty/whitespace as an empty object — the two states that mean "nothing
 * configured yet" rather than "something I must not touch".
 *
 * A file that exists and holds bytes that are not JSON throws
 * {@link UnparseableConfigError} and never returns an empty object, so no caller
 * can mistake it for a fresh file and write over it.
 */
export function readJsonOrEmpty(path: string): JsonObject {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  if (raw.trim() === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new UnparseableConfigError(path, error);
  }
  // Literal `null` parses without error. It is not an object, but it is also not
  // something worth refusing over — treat it as the empty object the file is
  // trying to be, exactly as the Go port does.
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed as JsonObject;
}

/**
 * Write `data` as 2-space-indented JSON with a trailing newline, creating parent
 * directories as needed. See the file header for why the exact shape matters.
 */
export function writeJsonPretty(path: string, data: JsonObject): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o644 });
}

/**
 * Walk `obj` down `segments` and return the value there.
 *
 * PATH SEGMENTS, NOT A DOTTED STRING. The Go port made this change deliberately
 * and the reason transfers unchanged: a config key that itself contains a dot is
 * unreachable under dot-splitting, and worse, a dotted `setPath` on such a key
 * silently creates a NESTED object instead of the flat key the caller meant.
 *
 * The `found` flag distinguishes "key absent" from "key present holding JSON
 * null" — a key explicitly set to null is somebody's deliberate configuration
 * and must classify as a conflict, not as an empty slot to fill.
 */
export function getPath(obj: JsonObject, segments: readonly string[]): { value: JsonValue; found: boolean } {
  let cur: JsonValue = obj;
  for (const key of segments) {
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) return { value: null, found: false };
    if (!Object.prototype.hasOwnProperty.call(cur, key)) return { value: null, found: false };
    cur = (cur as JsonObject)[key]!;
  }
  return { value: cur, found: true };
}

/**
 * Return a NEW object with `value` set at `segments`; `obj` is not mutated, and
 * neither is any object reachable from it.
 *
 * Only the objects ON the path are copied — siblings are carried by reference,
 * which is safe precisely because nothing in this module ever mutates in place.
 * That is what lets a caller hold a plan's data and compare it against what was
 * actually written.
 *
 * An intermediate segment holding a non-object is REPLACED by a fresh object.
 * Refusing instead would mean a config write could be permanently blocked by a
 * scalar sitting where a container belongs.
 */
export function setPath(obj: JsonObject, segments: readonly string[], value: JsonValue): JsonObject {
  if (segments.length === 0) return obj;
  const root: JsonObject = { ...obj };
  let cur = root;
  for (let i = 0; i < segments.length; i += 1) {
    const key = segments[i]!;
    if (i === segments.length - 1) {
      cur[key] = value;
      break;
    }
    const child = cur[key];
    const next: JsonObject =
      child !== null && typeof child === 'object' && !Array.isArray(child) ? { ...(child as JsonObject) } : {};
    cur[key] = next;
    cur = next;
  }
  return root;
}

/** Return a NEW object with the key at `segments` removed. Same copy-on-write
 * discipline as {@link setPath}. */
export function deletePath(obj: JsonObject, segments: readonly string[]): JsonObject {
  if (segments.length === 0) return obj;
  const root: JsonObject = { ...obj };
  let cur = root;
  for (let i = 0; i < segments.length; i += 1) {
    const key = segments[i]!;
    if (i === segments.length - 1) {
      delete cur[key];
      break;
    }
    const child = cur[key];
    if (child === null || typeof child !== 'object' || Array.isArray(child)) return root;
    const next: JsonObject = { ...(child as JsonObject) };
    cur[key] = next;
    cur = next;
  }
  return root;
}

/**
 * Order-insensitive structural comparison of two decoded-JSON values.
 *
 * ⚠️ DO NOT "SIMPLIFY" THIS INTO `JSON.stringify(a) === JSON.stringify(b)`.
 * That is precisely what the deleted Node CLI did, and it is sensitive to KEY
 * ORDER: `{command, args}` and `{args, command}` were two different entries, so
 * a user — or a future version of the host app rewriting its own config — who
 * reordered the keys in a Landfall entry it otherwise left alone saw it
 * classified as a `conflict`: never upgraded, never removable by the tool that
 * wrote it. The Go port fixed this as a documented behaviour change; this port
 * inherits the fix, not the bug.
 */
export function equalJson(a: JsonValue, b: JsonValue): boolean {
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((el, i) => equalJson(el, b[i]!));
  }
  if (typeof a === 'object' || typeof b === 'object') {
    if (typeof a !== 'object' || typeof b !== 'object') return false;
    const ao = a as JsonObject;
    const bo = b as JsonObject;
    const ak = Object.keys(ao);
    if (ak.length !== Object.keys(bo).length) return false;
    return ak.every((k) => Object.prototype.hasOwnProperty.call(bo, k) && equalJson(ao[k]!, bo[k]!));
  }
  return a === b;
}

/** The list at `keyPath`, or an empty list when the key is absent or holds
 * something that is not a list. Never throws — a scalar where a list belongs is
 * a config we did not write and must not reason about. */
export function listAt(data: JsonObject, keyPath: readonly string[]): JsonValue[] {
  const { value, found } = getPath(data, keyPath);
  if (!found || !Array.isArray(value)) return [];
  return value;
}
