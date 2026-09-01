// change-journal.ts — FR-044's durable record of every change Landfall Edge
// writes into another tool's configuration (Landfall Edge T131).
//
// ⚠️ THE WRITE ORDERING IS THE WHOLE GUARANTEE, and it is the one thing here
// that cannot be fixed later. The journal is appended BEFORE the config write
// (intent), and appended again after it (confirm). research.md R9 records this
// explicitly: *"the change journal is only as good as its write ordering"*.
//
// Write-then-journal loses the change that matters most — the one interrupted by
// a crash, a power loss or a `kill -9` between the two operations — because the
// config now holds a Landfall value that no journal mentions. Journal-then-write
// can only ever produce the opposite error: a journalled intent for a write that
// never landed, which is INERT, because every removal in `reverse.ts` is gated on
// byte-equality with the journalled value. Nothing matches, nothing is removed.
// One ordering can strand a change forever; the other can only be slightly
// pessimistic. That asymmetry is why this is not a preference.
//
// ⚠️ WHY A JOURNAL AND NOT A COMPILED-IN LIST. `landfall-cli` derives "what did
// we write?" from a compiled-in constant plus a compiled-in list of superseded
// forms, which works because it has exactly one frozen entry. Edge writes hooks
// and per-harness configuration across three tiers, and — the case the CLI's
// model structurally cannot cover — an uninstall run by a NEWER Edge must
// reverse what an OLDER Edge wrote. A list compiled into the running binary
// knows only what the running version writes.
//
// ⚠️ EDGE'S OWN FILES ARE NOT JOURNALED, DELIBERATELY. The pkg receipt is their
// bill of materials (`pkgutil --files ai.landfalls.edge`), so the uninstaller
// stays correct across versions without a hardcoded path list that drifts
// silently and is invisible until a year later. This journal is only for what
// Edge writes into somebody ELSE's file.
//
// ── TWO STORES, ONE SOURCE OF TRUTH, AND THE SPLIT IS DELIBERATE ──────────
//
// `MirrorStore`'s `change_journal` table already exists (T027, Phase 2) and its
// own comment names this file as the thing that writes the intent record. Both
// are kept and neither is a fork:
//
//   THE JSONL IS WHAT THE UNINSTALLER READS. It has to be. The uninstaller runs
//   as root from an MDM script, at the moment Landfall Edge is being removed:
//   the mirror database is encrypted with a key in the USER's Keychain that root
//   cannot read, and the database itself sits inside the state directory the pkg
//   receipt removes. Reversal cannot depend on either. The JSONL is plain text
//   at a fixed path, readable with no key, and holds INTENTS as well as
//   confirmations — which the table, by construction, does not.
//
//   THE TABLE IS A PROJECTION FOR THE RUNNING DAEMON — a cheap indexed read of
//   "what has Edge written to my configuration?", for the panel. It is fed here
//   so it cannot drift from the journal, and it is never consulted by
//   `reverse.ts`. Two readers, one writer, one authority.
import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  listAt,
  readJsonOrEmpty,
  setPath,
  writeJsonPretty,
  type JsonObject,
  type JsonValue,
} from '../../uninstall/json-merge';
import { MARKER_FLAG, MARKER_KEY, markerToken, withMarker } from '../../uninstall/marker';

/** The journal's own schema version, on every record. A reader that meets a
 * version it does not know must refuse to reverse rather than guess — see
 * `reverse.ts`. */
export const JOURNAL_VERSION = 1 as const;

/** The journal filename, identical in both locations. */
export const JOURNAL_FILENAME = 'edge-changes.jsonl';

/** Where a registration's value sits inside the target file. */
export type RegistrationShape =
  /** One ELEMENT of a list (a hook config: a list per event that the user writes
   * into too, so the unit is an element and every other element survives). */
  | 'list'
  /** The whole value at a key path (an MCP server entry: one key holding one
   * object, so "is it ours?" is a whole-value comparison). */
  | 'value';

/** The fields shared by all three record phases. */
export interface ChangeRecordCommon {
  v: typeof JOURNAL_VERSION;
  /** Stable across the intent/confirm pair — this is what ties them together. */
  changeId: string;
  /** The Edge version that wrote it. On the record so a newer uninstaller can
   * say *which* version left something behind. */
  edgeVersion: string;
  at: string;
  /** Absolute path of the file written. */
  target: string;
  /** Key path SEGMENTS, never a dotted string — see `json-merge.ts`'s `getPath`. */
  keyPath: string[];
  shape: RegistrationShape;
  /** The array position the element was appended at, when `shape` is `list`.
   * Advisory: reversal matches on VALUE, never on position, because any other
   * tool appending to the same list moves it. */
  arrayPosition?: number;
  /** The exact value written, marker included — this is the byte-equality
   * target the reversal compares against. */
  value: JsonValue;
  marker: string;
  /** sha256 of the target file BEFORE the write; `null` when it did not exist. */
  sha256Before: string | null;
}

export type ChangeRecord =
  | (ChangeRecordCommon & { phase: 'intent' })
  | (ChangeRecordCommon & { phase: 'confirmed'; sha256After: string })
  | (ChangeRecordCommon & { phase: 'failed'; error: string });

/** sha256 of a file's bytes, or `null` when the file does not exist. Hex, so it
 * is comparable to what `shasum -a 256` prints in the SC-010 harness. */
export function sha256File(path: string): string | null {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export interface JournalLocations {
  /** `/Library/Application Support/Landfall/edge-changes.jsonl` — changes made
   * to machine-wide configuration. */
  system: string;
  /** `~/Library/Application Support/Landfall/edge-changes.jsonl` — where harness
   * configuration actually lives, so where almost every record lands. */
  user: string;
}

/**
 * Both journal paths, re-read from the environment on every call.
 *
 * Re-reading rather than caching at module load is the same testability seam
 * `platform.go:80-91` keeps for exactly the same reason: the SC-010 harness has
 * to run against a sandboxed root, and a value frozen at import time cannot be
 * redirected by a test that has not yet run. `LANDFALL_TEST_SYSTEM_ROOT`
 * replaces the hardcoded `/Library` (there is no per-user env var for it, unlike
 * HOME-relative paths); it is never set outside a test process.
 */
export function journalPaths(): JournalLocations {
  const systemRoot = process.env.LANDFALL_TEST_SYSTEM_ROOT || '/';
  return {
    system: join(systemRoot, 'Library', 'Application Support', 'Landfall', JOURNAL_FILENAME),
    user: join(process.env.HOME || homedir(), 'Library', 'Application Support', 'Landfall', JOURNAL_FILENAME),
  };
}

/** The subset of `MirrorStore` this module writes to. A narrow structural type
 * rather than the class: the journal must be constructible in a context that has
 * no mirror at all (the uninstaller, a first-run attach before any incident),
 * and depending on the whole store would make that impossible. */
export interface ConfirmedChangeSink {
  recordConfirmedChange(row: {
    changeId: string;
    targetPath: string;
    keyPath: string;
    writtenValue: string;
    sha256Before: string;
    sha256After: string;
    at: string;
    edgeVersion: string;
  }): void;
}

export interface ChangeJournalOptions {
  /** The journal file this instance appends to. Defaults to the per-user one:
   * harness configuration is per-user, so that is where changes land. */
  path?: string;
  edgeVersion: string;
  /** The mirror's `change_journal` table, when a mirror is open. Optional and
   * PROJECTION-ONLY — see this file's header on why reversal never reads it. */
  store?: ConfirmedChangeSink;
  now?: () => Date;
  newChangeId?: () => string;
}

/** What a journaled write did. */
export interface JournaledWriteResult {
  outcome: 'written' | 'already-present' | 'failed';
  changeId: string;
  /** The exact marked value written (or the one already present). */
  value: JsonValue;
  detail?: string;
}

/**
 * The append-only journal, plus the only sanctioned way to write a registration
 * into a third-party config file.
 *
 * The write lives HERE rather than in a separate writer that "should" journal
 * first, because a design where journaling is a step callers are expected to
 * remember is one where FR-044 holds until the first caller that forgets.
 */
export class ChangeJournal {
  private readonly path: string;
  private readonly edgeVersion: string;
  private readonly store?: ConfirmedChangeSink;
  private readonly now: () => Date;
  private readonly newChangeId: () => string;

  constructor(options: ChangeJournalOptions) {
    this.path = options.path ?? journalPaths().user;
    this.edgeVersion = options.edgeVersion;
    if (options.store) this.store = options.store;
    this.now = options.now ?? ((): Date => new Date());
    this.newChangeId = options.newChangeId ?? randomUUID;
  }

  /** Where this journal writes. Exposed so the uninstaller can report the path
   * it read, rather than the reader having to infer it. */
  get file(): string {
    return this.path;
  }

  /** Append one record. Append-only and fsync-free: a torn last line is expected
   * and is handled by {@link read}, whereas rewriting the file to "fix" it would
   * make the journal something a crash can truncate to nothing. */
  append(record: ChangeRecord): void {
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o644 });
  }

  /**
   * Every record in the journal, in write order.
   *
   * A line that does not parse is SKIPPED AND COUNTED rather than throwing. The
   * expected instance is the last line of a journal a crash truncated mid-append
   * — refusing to read the whole journal because its final line is half-written
   * would turn one interrupted write into an uninstall that can reverse nothing
   * at all. The count is surfaced so "the journal was damaged" is reportable
   * instead of silent.
   */
  read(): { records: ChangeRecord[]; unreadableLines: number } {
    return readJournalFile(this.path);
  }

  /**
   * Write one registration into a third-party config file, journaling before and
   * after.
   *
   * Idempotent: a value byte-equal to what would be written (marker aside) is
   * reported `already-present` and NOTHING is written — an installer that
   * appended a second copy on every run would leave a list this tool's own
   * uninstall then had to remove twice.
   */
  writeRegistration(input: {
    target: string;
    keyPath: string[];
    shape: RegistrationShape;
    /** The unmarked template. The marker is applied here so no caller can write
     * an unmarked value by forgetting a step. */
    entry: JsonValue;
  }): JournaledWriteResult {
    const changeId = this.newChangeId();
    const marker = markerToken('edge', changeId);
    const value = withMarker(input.entry, changeId);
    const sha256Before = sha256File(input.target);

    let data: JsonObject;
    try {
      data = readJsonOrEmpty(input.target);
    } catch (error) {
      // An unparseable existing file is NEVER overwritten — see
      // `UnparseableConfigError`. Journaled as `failed` so the attempt itself is
      // on the record: an operator debugging "why did Edge not instrument this
      // harness" should find the answer in the journal, not in nothing.
      const failed: ChangeRecord = {
        v: JOURNAL_VERSION,
        changeId,
        edgeVersion: this.edgeVersion,
        at: this.now().toISOString(),
        target: input.target,
        keyPath: input.keyPath,
        shape: input.shape,
        value,
        marker,
        sha256Before,
        phase: 'failed',
        error: String(error),
      };
      this.append(failed);
      return { outcome: 'failed', changeId, value, detail: String(error) };
    }

    const existing = input.shape === 'list' ? listAt(data, input.keyPath) : [];
    if (input.shape === 'list' && existing.some((el) => sameRegistration(el, value))) {
      return { outcome: 'already-present', changeId, value };
    }
    if (input.shape === 'value') {
      const current = pathValue(data, input.keyPath);
      if (current !== undefined && sameRegistration(current, value)) {
        return { outcome: 'already-present', changeId, value };
      }
      if (current !== undefined) {
        // Somebody else's value is at our key. NEVER overwritten — the same rule
        // `jsonmerge.go`'s `conflict` encodes, and the reason install is
        // all-or-nothing there.
        return {
          outcome: 'failed',
          changeId,
          value,
          detail: `${input.keyPath.join('.')} already holds a value Landfall Edge did not write`,
        };
      }
    }

    const intent: ChangeRecord = {
      v: JOURNAL_VERSION,
      changeId,
      edgeVersion: this.edgeVersion,
      at: this.now().toISOString(),
      target: input.target,
      keyPath: input.keyPath,
      shape: input.shape,
      ...(input.shape === 'list' ? { arrayPosition: existing.length } : {}),
      value,
      marker,
      sha256Before,
      phase: 'intent',
    };
    this.append(intent);

    try {
      const next =
        input.shape === 'list'
          ? setPath(data, input.keyPath, [...existing, value])
          : setPath(data, input.keyPath, value);
      writeJsonPretty(input.target, next);
    } catch (error) {
      this.append({ ...intent, phase: 'failed', error: String(error) });
      return { outcome: 'failed', changeId, value, detail: String(error) };
    }

    const sha256After = sha256File(input.target)!;
    this.append({ ...intent, phase: 'confirmed', sha256After });
    // The projection, AFTER the JSONL confirmation. Ordering matters here for
    // the same reason it does above: the file is the authority, and a table row
    // that existed for a confirmation the file never recorded would be a second
    // answer to "what did Edge write?" that only the panel could see.
    try {
      this.store?.recordConfirmedChange({
        changeId,
        targetPath: input.target,
        keyPath: input.keyPath.join('.'),
        writtenValue: JSON.stringify(value),
        sha256Before: sha256Before ?? '',
        sha256After,
        at: intent.at,
        edgeVersion: this.edgeVersion,
      });
    } catch {
      // A projection that cannot be written is not a failed change. The change
      // IS recorded — in the file the uninstaller actually reads — and failing
      // the write here would roll back nothing and report a success as an error.
    }
    return { outcome: 'written', changeId, value };
  }
}

/** Read one journal file. Exported so the uninstaller can read BOTH locations
 * without constructing a writer for each. */
export function readJournalFile(path: string): { records: ChangeRecord[]; unreadableLines: number } {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { records: [], unreadableLines: 0 };
    throw error;
  }
  const records: ChangeRecord[] = [];
  let unreadableLines = 0;
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const parsed = JSON.parse(line) as ChangeRecord;
      if (typeof parsed?.changeId !== 'string' || typeof parsed?.target !== 'string') {
        unreadableLines += 1;
        continue;
      }
      records.push(parsed);
    } catch {
      unreadableLines += 1;
    }
  }
  return { records, unreadableLines };
}

/**
 * Two registrations are "the same registration" when they are equal ignoring the
 * marker's changeId.
 *
 * A marker is per-WRITE, so two runs of the same install produce two different
 * tokens for an otherwise identical entry. Comparing them raw would make every
 * re-install append a duplicate; comparing them with the marker stripped is what
 * makes the write idempotent. Removal, by contrast, compares RAW — see
 * `reverse.ts` — because there the exact bytes are the point.
 */
function sameRegistration(a: JsonValue, b: JsonValue): boolean {
  return JSON.stringify(stripMarker(a)) === JSON.stringify(stripMarker(b));
}

function stripMarker(value: JsonValue): JsonValue {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value
      .filter((v) => !(typeof v === 'string' && v.startsWith(`${MARKER_FLAG}=`)))
      .map((v) => stripMarker(v));
  }
  const out: JsonObject = {};
  for (const [k, v] of Object.entries(value as JsonObject)) {
    if (k === MARKER_KEY) continue;
    out[k] = stripMarker(v);
  }
  return out;
}

function pathValue(data: JsonObject, keyPath: readonly string[]): JsonValue | undefined {
  let cur: JsonValue = data;
  for (const key of keyPath) {
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, key)) return undefined;
    cur = (cur as JsonObject)[key]!;
  }
  return cur;
}
