// spool.ts — the outbound queue (Landfall Edge T070/T062; `data-model.md` §10's
// "Outbound spool" companion).
//
// APPEND-ONLY JSONL + `fsync` PER WRITE, NOT SQLITE, and that is a decision
// rather than an inconsistency with the mirror next door. The access pattern is
// append-and-drain: one writer, one reader, strictly ordered, never queried. A
// table would buy indexes nothing asks for and cost a second file format to
// recover after a crash. `data-model.md` §10 states this choice; this file is
// the port of the state machine that makes it safe.
//
// PORTED FROM `internal/spool/spool.go` AT PIN `6d8c3ba`, deliberately, because
// four of its behaviours are earned rather than obvious and each one is a bug
// somebody already had:
//
//   1. `claim()` (→ `publishing`) IS TAKEN BEFORE THE NETWORK CALL, so a crash
//      mid-publish reads afterwards as "outcome unknown" rather than as "never
//      attempted". `recover()` returns exactly those, for the caller to
//      reconcile against the room — resetting them to `queued` here would
//      manufacture the duplicate this design exists to avoid.
//   2. LAST RECORD WINS on a fold by id, so a state change is an append rather
//      than an in-place edit.
//   3. A TORN TRAILING LINE IS DISCARDED, not an error. A half-written line is
//      by definition a write that never completed, so it was never an accepted
//      entry.
//   4. `compact()` WRITES A TEMP FILE AND RENAMES, so an interrupted compaction
//      leaves the original intact rather than a half-written queue.
//
// ⚠️ THE BOUND IS NOT THE CLI'S `Max = 50`, AND THE DIFFERENCE IS THE POINT.
// That figure was sized for MANUAL hand-off publishes, where fifty queued items
// is a lot of unpublished human writing. FR-008's automatic capture runs
// continuously, and plan.md's own datapoint is **2,034 timeline events in one
// real incident with three agents**. A 50-entry spool would start refusing
// findings inside the first minutes of an offline stretch — precisely the
// stretch SC-011 promises it survives. See {@link MAX_UNRESOLVED_ENTRIES}.
//
// ⚠️ IT REFUSES; IT DOES NOT DROP. At either bound, `accept()` throws
// {@link SpoolFullError} and the caller MUST surface it. Silently dropping a
// responder's findings is the quiet failure FR-012 exists to prevent, and
// "believing a finding reached the room when it did not" is the failure this
// whole package is written against.
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';

import { isUnresolved, type SpoolEntry, type SpoolPayloadKind } from './entry';
import { STATE_DIR_MODE, STATE_FILE_MODE } from '../mirror/store';

/**
 * The entry bound: an order of magnitude above the 2,034-event real incident
 * plan.md records, so a whole incident's capture volume fits inside one offline
 * stretch (SC-011, as restated in T062).
 *
 * Counted over UNRESOLVED entries (`queued` + `publishing`), not over file
 * length: a spool that has published ten thousand entries and compacted them is
 * empty, and bounding the file would refuse work for a queue that owes nothing.
 */
export const MAX_UNRESOLVED_ENTRIES = 20_000;

/**
 * The companion byte bound, so a few pathological entries cannot consume the
 * disk on a responder's laptop while the entry count still looks healthy.
 *
 * A capture's one free-text field is capped at 400 characters
 * (`CAPTURE_SUMMARY_MAX`), so 20,000 ordinary captures land near ~20 MB; 64 MiB
 * leaves room for findings, which carry artifact references, without leaving
 * room for a runaway.
 */
export const MAX_SPOOL_BYTES = 64 * 1024 * 1024;

/** Which bound refused the entry. Named because the two need different actions
 * from whoever reads the message: one means "you have been offline a very long
 * time", the other means "something is producing enormous entries". */
export type SpoolFullReason = 'entry-bound' | 'byte-bound';

export class SpoolFullError extends Error {
  constructor(
    readonly reason: SpoolFullReason,
    readonly limit: number,
    readonly observed: number,
  ) {
    super(
      reason === 'entry-bound'
        ? `outbound spool is full: ${observed} unresolved entries at the ${limit}-entry bound`
        : `outbound spool is full: ${observed} bytes at the ${limit}-byte bound`,
    );
    this.name = 'SpoolFullError';
  }
}

export interface SpoolOptions {
  /** The spool root. One directory per workspace, NEVER shared with the CLI's:
   * its own spool "assumes a single owner per file and takes no cross-process
   * lock", so two writers in one directory is a corruption bug. */
  dir: string;
  now?: () => Date;
  maxUnresolvedEntries?: number;
  maxBytes?: number;
}

export interface AcceptInput {
  incidentId: string;
  kind: SpoolPayloadKind;
  /** Already redacted. See this file's header and `capture/pipeline.ts`. */
  body: Record<string, unknown>;
  /** Supplied by the caller so a capture's spool id and its local `capture.id`
   * are the same value. Generated when absent. */
  id?: string;
  idempotencyKey?: string;
  /** Path addressing for the decision kinds — see {@link SpoolEntry.target}. */
  target?: string;
}

/**
 * One workspace's durable outbound queue, one file per incident.
 *
 * Per-incident files are what make "an investigator attached to two incidents at
 * once" (spec.md:220, T076) work without a special case: two incidents are two
 * files, drained independently, and neither can refuse the other's writes or
 * leak an entry into the other's room.
 */
export class Spool {
  private readonly dir: string;
  private readonly now: () => Date;
  private readonly maxUnresolved: number;
  private readonly maxBytes: number;

  constructor(options: SpoolOptions) {
    this.dir = options.dir;
    this.now = options.now ?? (() => new Date());
    this.maxUnresolved = options.maxUnresolvedEntries ?? MAX_UNRESOLVED_ENTRIES;
    this.maxBytes = options.maxBytes ?? MAX_SPOOL_BYTES;
    mkdirSync(this.dir, { recursive: true, mode: STATE_DIR_MODE });
  }

  /** Where this spool keeps its files. Exposed for diagnostics and for the
   * state-directory separation test. */
  get path(): string {
    return this.dir;
  }

  fileFor(incidentId: string): string {
    return join(this.dir, `${safeName(incidentId)}.jsonl`);
  }

  /**
   * Durably record one outbound item and return it.
   *
   * Performs NO network I/O: it sits on the capture tap's calling path, and
   * FR-013 forbids capture delaying the investigator's turn.
   *
   * `fsync`s before returning. Without that, FR-010 is a comment rather than a
   * guarantee — the process can die between the write and the flush, and the
   * responder is told their finding was accepted when it is gone.
   */
  accept(input: AcceptInput): SpoolEntry {
    const existing = this.load(input.incidentId);
    const unresolved = existing.filter(isUnresolved).length;
    if (unresolved >= this.maxUnresolved) {
      throw new SpoolFullError('entry-bound', this.maxUnresolved, unresolved);
    }

    const serialized = JSON.stringify(input.body);
    const bytes = this.bytesOnDisk(input.incidentId);
    if (bytes + serialized.length > this.maxBytes) {
      throw new SpoolFullError('byte-bound', this.maxBytes, bytes + serialized.length);
    }

    const entry: SpoolEntry = {
      id: input.id ?? randomUUID(),
      incidentId: input.incidentId,
      kind: input.kind,
      state: 'queued',
      createdAt: this.now().toISOString(),
      idempotencyKey: input.idempotencyKey ?? randomUUID(),
      contentHash: contentHashOf(input.body),
      body: input.body,
      ...(input.target ? { target: input.target } : {}),
      attempts: 0,
    };
    this.appendSync(entry);
    return entry;
  }

  /**
   * Is this exact content already queued or published for this incident?
   *
   * T076's duplicate-finding rule: an agent that proposes the same finding twice
   * — a retry with a fresh key, a re-run of the same analysis — should not put a
   * second copy on a shared timeline. Answered on the CONTENT HASH as well as
   * the idempotency key, because a fresh key with identical content is exactly
   * the case a key-only check misses. Never resolved by silently discarding:
   * the caller reports the duplicate to the investigator.
   */
  findDuplicate(
    incidentId: string,
    match: { idempotencyKey?: string; contentHash?: string },
  ): SpoolEntry | undefined {
    return this.load(incidentId).find(
      (e) =>
        e.state !== 'abandoned' &&
        ((match.idempotencyKey !== undefined && e.idempotencyKey === match.idempotencyKey) ||
          (match.contentHash !== undefined && e.contentHash === match.contentHash)),
    );
  }

  /**
   * Entries left `publishing` by a process that no longer exists.
   *
   * Returned rather than reset, because deciding is not this class's job: their
   * outcome is genuinely unknown (the publish may have landed before the crash),
   * and the caller asks the local mirror whether each one already reached the
   * room before acking or republishing.
   */
  recover(incidentId: string): SpoolEntry[] {
    return this.load(incidentId).filter((e) => e.state === 'publishing');
  }

  /** The oldest entry ready to publish, or `undefined`. */
  next(incidentId: string): SpoolEntry | undefined {
    return this.load(incidentId).find((e) => e.state === 'queued');
  }

  /** Everything not yet resolved, oldest first. For diagnostics and for the
   * counters the daemon's `status` surfaces. */
  pending(incidentId: string): SpoolEntry[] {
    return this.load(incidentId).filter(isUnresolved);
  }

  /** Every record, folded. Exposed for the retention purge (T072), which has to
   * see resolved entries too in order to compact them away. */
  all(incidentId: string): SpoolEntry[] {
    return this.load(incidentId);
  }

  /** Take the claim BEFORE the network call. See this file's header. */
  claim(incidentId: string, id: string): void {
    this.mark(incidentId, id, (e) => {
      e.state = 'publishing';
    });
  }

  /** Published — only after the server confirms, or after reconciliation proves
   * it landed before a crash. */
  ack(incidentId: string, id: string): void {
    this.mark(incidentId, id, (e) => {
      e.state = 'published';
    });
  }

  /** Return an entry to the queue and record why, for backoff. */
  fail(incidentId: string, id: string, cause?: unknown): void {
    this.mark(incidentId, id, (e) => {
      e.state = 'queued';
      e.attempts += 1;
      if (cause !== undefined) {
        // The MESSAGE only, capped. A cause is rendered in the panel, and a
        // server error body is untrusted text from a network peer.
        e.lastError = String((cause as { message?: unknown })?.message ?? cause).slice(0, 200);
      }
    });
  }

  /**
   * Abandon every unresolved entry for an incident and return how many.
   *
   * The count exists so the caller can SAY so. Silently dropping a responder's
   * findings because they left the room — or because FR-014's window closed over
   * them — is precisely the quiet failure FR-012 forbids.
   */
  abandon(incidentId: string): number {
    let n = 0;
    for (const entry of this.load(incidentId)) {
      if (!isUnresolved(entry)) continue;
      this.mark(incidentId, entry.id, (e) => {
        e.state = 'abandoned';
      });
      n += 1;
    }
    return n;
  }

  /**
   * Abandon ONE entry. The per-entry form of {@link abandon}, used by the
   * retention purge (T072), which drops a specific expired window rather than a
   * whole room's queue. Goes through the same append-only state machine, so the
   * transition is exactly as crash-safe as every other one.
   */
  markAbandoned(incidentId: string, id: string): void {
    this.mark(incidentId, id, (e) => {
      e.state = 'abandoned';
    });
  }

  /**
   * Rewrite the file without `published`/`abandoned` entries.
   *
   * Temp file + rename, so an interrupted compaction leaves the original intact
   * rather than a half-written queue.
   */
  compact(incidentId: string): void {
    const kept = this.load(incidentId).filter(isUnresolved);
    const file = this.fileFor(incidentId);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, kept.map((e) => `${JSON.stringify(e)}\n`).join(''), {
      mode: STATE_FILE_MODE,
    });
    renameSync(tmp, file);
  }

  /** Total bytes this incident's spool file occupies. `0` when it does not
   * exist yet, which is the honest answer and not an error. */
  bytesOnDisk(incidentId: string): number {
    try {
      return statSync(this.fileFor(incidentId)).size;
    } catch {
      return 0;
    }
  }

  // -------------------------------------------------------------------------

  private appendSync(entry: SpoolEntry): void {
    const fd = openSync(this.fileFor(entry.incidentId), 'a', STATE_FILE_MODE);
    try {
      writeSync(fd, `${JSON.stringify(entry)}\n`);
      // The whole reason this is not `appendFileSync`: without the fsync the
      // process can die between the write and the flush, and the responder was
      // told their finding was accepted.
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  private mark(incidentId: string, id: string, fn: (entry: SpoolEntry) => void): void {
    const entry = this.load(incidentId).find((e) => e.id === id);
    if (!entry) throw new Error(`spool: no entry ${id}`);
    fn(entry);
    this.appendSync(entry);
  }

  /**
   * Read the file and fold it into the current state of each entry: later
   * records for the same id win, first-seen order is preserved.
   *
   * A line that will not parse is DISCARDED rather than thrown. Only the final
   * line can legitimately be torn, and anything else is corruption this class
   * cannot silently repair — but dropping one record is still better than
   * refusing to open the queue at all, which would make a single bad byte cost
   * the responder every finding behind it.
   */
  private load(incidentId: string): SpoolEntry[] {
    let raw: string;
    try {
      raw = readFileSync(this.fileFor(incidentId), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }

    const byId = new Map<string, SpoolEntry>();
    const order: string[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      let entry: SpoolEntry;
      try {
        entry = JSON.parse(line) as SpoolEntry;
      } catch {
        continue;
      }
      if (!entry?.id) continue;
      if (!byId.has(entry.id)) order.push(entry.id);
      byId.set(entry.id, entry);
    }
    return order.map((id) => byId.get(id)!);
  }
}

/**
 * The content hash used for duplicate detection.
 *
 * ⚠️ IT EXCLUDES `idempotencyKey`, AND THAT EXCLUSION IS THE WHOLE POINT. The
 * key is TRANSPORT METADATA, not content: a retry carries the same key and the
 * same content, while an agent that re-ran its own analysis mints a FRESH key
 * for identical content. Hashing the key in would make the second case
 * invisible, which is exactly the case a key-only check already misses — and two
 * copies of one finding on a shared timeline is the duplicated-investigation
 * problem this product exists to reduce.
 *
 * Deterministic across callers: keys are sorted, so two bodies that differ only
 * in property order hash the same.
 */
export function contentHashOf(body: Record<string, unknown>): string {
  const content = { ...body };
  delete content.idempotencyKey;
  const stable = Object.keys(content)
    .sort()
    .map((k) => [k, content[k]] as const);
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex');
}

/** Keep an incident id usable as a filename without inventing an escaping
 * scheme: anything outside the allowed set becomes `_`. Ported verbatim in
 * spirit from `spool.go`'s `safeName`. */
function safeName(value: string): string {
  if (!value) return 'unknown';
  return value.replace(/[^A-Za-z0-9_-]/g, '_');
}
