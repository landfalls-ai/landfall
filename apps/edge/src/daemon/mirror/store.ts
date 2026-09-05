// store.ts — the Edge local mirror (Landfall Edge T027; `data-model.md` §10).
//
// One SQLite database PER WORKSPACE, under an EDGE-OWNED state directory, with
// every payload column encrypted (see `crypto.ts`).
//
// ⚠️ NEVER THE CLI'S STATE DIRECTORY. `external/landfall-cli`'s spool "assumes a
// single owner per file and takes no cross-process lock", so two writers in one
// directory is not a style question, it is a corruption bug that only appears
// when both tools happen to be running — which, since Edge starts at login and
// the CLI starts with an agent session, is the normal case rather than the rare
// one. `test/state-dir-separation.spec.ts` ASSERTS the separation rather than
// documenting it.
//
// ⚠️ `PRAGMA key` IS NOT USED. See `crypto.ts`'s header for the verified reason
// (`node:sqlite` accepts it, ignores it, and leaves a readable file).
// `PRAGMA cipher`, `PRAGMA rekey` and every other SQLCipher-shaped pragma are
// the same trap wearing a different name.
//
// PRAGMAS THAT ARE LOAD-BEARING, not tuning:
//   - `journal_mode = WAL` — the daemon writes capture continuously while the
//     panel reads the mirror; a rollback journal serializes them and FR-013
//     forbids capture blocking anything.
//   - `secure_delete = ON` — without it, a deleted row's bytes stay in the file
//     until the page is reused, which makes FR-014's 7-day purge a promise the
//     file does not keep. This is the one pragma the retention requirement
//     actually depends on.
//   - `foreign_keys = ON` — SQLite's default is OFF, which is a surprising
//     default to inherit silently.
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  decryptPayload,
  encryptPayload,
  type MirrorKeyStore,
} from './crypto';
import { edgeStateDir, workspaceKey } from '../ipc/socket-path';

/** `0700` on every directory Edge creates, `0600` on every file. */
export const STATE_DIR_MODE = 0o700;
export const STATE_FILE_MODE = 0o600;

/** FR-014's window. Seven days, on WALL-CLOCK `created_at`. */
export const RETENTION_DAYS = 7;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

export function mirrorDbPath(
  key: string = workspaceKey(),
  stateDir: string = edgeStateDir(),
): string {
  return join(stateDir, 'mirror', `${key}.db`);
}

/** One mirrored timeline entry. `payload` is decrypted on read. */
export interface MirrorEntry {
  seq: number;
  incidentId: string;
  type: string;
  actor: Record<string, unknown>;
  payload: Record<string, unknown>;
  createdAt: string;
}

/** One raw capture, retained locally for FR-014's window and never transmitted
 * by default. */
export interface CaptureRow {
  id: string;
  incidentId: string;
  kind: string;
  createdAt: string;
  redactionCount: number;
  payload: Record<string, unknown>;
}

/** The durable reconciliation cursor (FR-003). */
export interface CursorRow {
  incidentId: string;
  asOfSeq: number;
  fetchedAt: string;
}

/**
 * The last `GET …/edge/context/frame` response, cached locally so US1 AS4's
 * offline read has something to serve.
 *
 * ⚠️ THIS IS A FIFTH TABLE, AND `data-model.md` §10 NAMES FOUR. The deviation is
 * deliberate and is recorded here rather than left for a reader to notice as a
 * discrepancy. The frame is not a copy of the timeline — it is core-api's
 * POLICY OUTPUT over the timeline: quarantine, then admission, then the
 * established-vs-working-theory classification, then presence merged with its
 * durable join/left fallback. `room-state.port.ts:69-70` is binding about where
 * that lives — *"ranking/policy stays in core-api, a driver supplies
 * primitives, not meaning"* — so re-deriving it on the daemon would be a second
 * implementation of core-api's own judgment, running on a responder's laptop,
 * able to disagree with the server about what has been ruled out. Caching the
 * server's answer and stamping it with its age is the only honest option, and
 * FR-004 asks for exactly that: last known state, marked stale.
 *
 * Encrypted like every other payload column, for the same reason: a frame's
 * `brief` carries the substance of the investigation.
 */
export interface FrameSnapshotRow {
  incidentId: string;
  /** The frame exactly as the control plane returned it. Opaque here on
   * purpose — the daemon does not interpret core-api's policy output. */
  frame: Record<string, unknown>;
  /** The frame's own `asOfSeq`, kept PLAINTEXT so the reconciler can compare
   * cursors without the Keychain key (`crypto.ts`'s plaintext-column rule). */
  asOfSeq: number;
  /** When this daemon received it. The basis for FR-004's age. */
  fetchedAt: string;
}

/** The FR-044 change journal's CONFIRMED records. The intent record is written
 * to append-only JSONL *before* the config write; this table holds what was
 * confirmed afterwards, which is what the uninstaller reverses. */
/** One third-party attach host this machine is attached through (feature
 * 20260905-104436, T036). `agentPubkey` is the host's PUBLIC identity for the
 * Edge agent it runs; never a secret. */
export interface AttachHostRow {
  hostId: string;
  agentPubkey: string;
  channelId: string;
  displayName: string;
  createdAt: string;
  verifiedAt?: string;
}

export interface ChangeJournalRow {
  changeId: string;
  targetPath: string;
  keyPath: string;
  writtenValue: string;
  sha256Before: string;
  sha256After: string;
  at: string;
  edgeVersion: string;
}

export interface PurgeReport {
  /** How many raw captures the reaper removed. */
  capturesPurged: number;
  /** The window they covered, so FR-010's "tell the participant what was
   * dropped" has something concrete to say. Absent when nothing was purged. */
  oldestPurgedAt?: string;
  newestPurgedAt?: string;
  /** True when the purge DECLINED to run because the clock moved backwards. */
  skippedForClockJump: boolean;
}

export interface MirrorStoreOptions {
  /** Full path to the database file. Defaults to the per-workspace path. */
  dbPath?: string;
  keyStore: MirrorKeyStore;
  /** Injected for tests and for the backward-clock-jump guard. */
  now?: () => Date;
}

/**
 * The local mirror.
 *
 * Synchronous by construction: `node:sqlite`'s `DatabaseSync` is a synchronous
 * API, and that is the right shape here — every call is a local file operation
 * measured in microseconds, and an async wrapper would add a microtask hop to
 * the capture path FR-013 says must never delay the investigator.
 */
export class MirrorStore {
  private readonly db: DatabaseSync;
  private readonly keyStore: MirrorKeyStore;
  private readonly now: () => Date;
  readonly path: string;

  constructor(options: MirrorStoreOptions) {
    this.path = options.dbPath ?? mirrorDbPath();
    this.keyStore = options.keyStore;
    this.now = options.now ?? (() => new Date());

    const dir = dirname(this.path);
    mkdirSync(dir, { recursive: true, mode: STATE_DIR_MODE });
    // `mkdirSync`'s mode is masked by the umask, so a umask of 022 silently
    // yields 0755 — which is exactly the mode this must not be.
    chmodSync(dir, STATE_DIR_MODE);

    this.db = new DatabaseSync(this.path);
    this.applyPragmas();
    this.migrate();

    // After the file exists. A database created 0644 and chmodded later has a
    // window; a database created by `DatabaseSync` inherits the umask, so this
    // closes it as early as the API allows.
    chmodSync(this.path, STATE_FILE_MODE);
  }

  private applyPragmas(): void {
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA secure_delete = ON');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA synchronous = NORMAL');
  }

  private migrate(): void {
    // `data-model.md` §10's tables, verbatim. Note which columns are NOT
    // encrypted and why — `crypto.ts`'s header has the reasoning; the schema is
    // where it becomes real.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mirror_entry (
        seq          INTEGER PRIMARY KEY,
        incident_id  TEXT    NOT NULL,
        type         TEXT    NOT NULL,
        actor_json   TEXT    NOT NULL,
        payload_enc  BLOB    NOT NULL,
        created_at   TEXT    NOT NULL
      );
      CREATE INDEX IF NOT EXISTS mirror_entry_incident ON mirror_entry (incident_id, seq);

      CREATE TABLE IF NOT EXISTS cursor (
        incident_id TEXT PRIMARY KEY,
        as_of_seq   INTEGER NOT NULL,
        fetched_at  TEXT    NOT NULL
      );

      CREATE TABLE IF NOT EXISTS frame_snapshot (
        incident_id TEXT PRIMARY KEY,
        as_of_seq   INTEGER NOT NULL,
        payload_enc BLOB    NOT NULL,
        fetched_at  TEXT    NOT NULL
      );

      CREATE TABLE IF NOT EXISTS capture (
        id              TEXT PRIMARY KEY,
        incident_id     TEXT    NOT NULL,
        kind            TEXT    NOT NULL,
        created_at      TEXT    NOT NULL,
        redaction_count INTEGER NOT NULL DEFAULT 0,
        payload_enc     BLOB    NOT NULL
      );
      CREATE INDEX IF NOT EXISTS capture_created_at ON capture (created_at);

      CREATE TABLE IF NOT EXISTS change_journal (
        change_id     TEXT PRIMARY KEY,
        target_path   TEXT NOT NULL,
        key_path      TEXT NOT NULL,
        written_value TEXT NOT NULL,
        sha256_before TEXT NOT NULL,
        sha256_after  TEXT NOT NULL,
        at            TEXT NOT NULL,
        edge_version  TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- Feature 20260905-104436 (T036): which third-party HOSTS this machine is
      -- attached through (Buzz Desktop today). Plaintext on purpose: a host id,
      -- a PUBLIC key and a channel id are addressing, not content, and a panel
      -- must be able to say "attached to Buzz" with the Keychain locked.
      -- Nothing here is a credential (data-model.md §6 of the Buzz feature).
      CREATE TABLE IF NOT EXISTS attach_hosts (
        host_id      TEXT PRIMARY KEY,
        agent_pubkey TEXT NOT NULL,
        channel_id   TEXT NOT NULL,
        display_name TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        verified_at  TEXT
      );
    `);
  }

  private key(): Buffer {
    return this.keyStore.getOrCreateKey();
  }

  // -------------------------------------------------------------------------
  // Mirror entries (FR-003 reconciliation, FR-004 local reads)
  // -------------------------------------------------------------------------

  /**
   * Upsert one mirrored entry. Keyed on `seq`, which is the control plane's and
   * the ONLY ordering authority (Appendix A7) — so a replayed event after a
   * reconnect overwrites rather than duplicating, which is FR-003's
   * "no missing and no duplicated entries" made structural instead of
   * defensive.
   */
  putEntry(entry: MirrorEntry): void {
    const enc = encryptPayload(
      JSON.stringify(entry.payload),
      this.key(),
      String(entry.seq),
      entry.createdAt,
    );
    this.db
      .prepare(
        `INSERT INTO mirror_entry (seq, incident_id, type, actor_json, payload_enc, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(seq) DO UPDATE SET
           incident_id = excluded.incident_id,
           type        = excluded.type,
           actor_json  = excluded.actor_json,
           payload_enc = excluded.payload_enc,
           created_at  = excluded.created_at`,
      )
      .run(entry.seq, entry.incidentId, entry.type, JSON.stringify(entry.actor), enc, entry.createdAt);
  }

  /** Entries for an incident with `seq > sinceSeq`, in order. */
  entriesSince(incidentId: string, sinceSeq: number): MirrorEntry[] {
    const rows = this.db
      .prepare(
        `SELECT seq, incident_id, type, actor_json, payload_enc, created_at
           FROM mirror_entry WHERE incident_id = ? AND seq > ? ORDER BY seq ASC`,
      )
      .all(incidentId, sinceSeq) as Array<Record<string, unknown>>;
    return rows.map((row) => this.toEntry(row));
  }

  /**
   * Is this exact `seq` already mirrored?
   *
   * A plaintext-column question, so it costs no decryption and works with the
   * Keychain locked — which matters because it runs on the push path for every
   * arriving event. Reading the row and comparing would have been the same
   * answer at the cost of a decrypt per event.
   */
  hasEntry(incidentId: string, seq: number): boolean {
    const row = this.db
      .prepare('SELECT 1 AS present FROM mirror_entry WHERE incident_id = ? AND seq = ?')
      .get(incidentId, seq) as { present: number } | undefined;
    return row !== undefined;
  }

  /** The highest `seq` mirrored for an incident, or -1. */
  headSeq(incidentId: string): number {
    const row = this.db
      .prepare('SELECT MAX(seq) AS head FROM mirror_entry WHERE incident_id = ?')
      .get(incidentId) as { head: number | null } | undefined;
    return typeof row?.head === 'number' ? row.head : -1;
  }

  private toEntry(row: Record<string, unknown>): MirrorEntry {
    const seq = Number(row.seq);
    const createdAt = String(row.created_at);
    const payload = decryptPayload(
      Buffer.from(row.payload_enc as Uint8Array),
      this.key(),
      String(seq),
      createdAt,
    );
    return {
      seq,
      incidentId: String(row.incident_id),
      type: String(row.type),
      actor: JSON.parse(String(row.actor_json)) as Record<string, unknown>,
      payload: JSON.parse(payload) as Record<string, unknown>,
      createdAt,
    };
  }

  // -------------------------------------------------------------------------
  // Cursor (FR-003)
  // -------------------------------------------------------------------------

  setCursor(cursor: CursorRow): void {
    this.db
      .prepare(
        `INSERT INTO cursor (incident_id, as_of_seq, fetched_at) VALUES (?, ?, ?)
         ON CONFLICT(incident_id) DO UPDATE SET
           as_of_seq = excluded.as_of_seq, fetched_at = excluded.fetched_at`,
      )
      .run(cursor.incidentId, cursor.asOfSeq, cursor.fetchedAt);
  }

  getCursor(incidentId: string): CursorRow | undefined {
    const row = this.db
      .prepare('SELECT incident_id, as_of_seq, fetched_at FROM cursor WHERE incident_id = ?')
      .get(incidentId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      incidentId: String(row.incident_id),
      asOfSeq: Number(row.as_of_seq),
      fetchedAt: String(row.fetched_at),
    };
  }

  /**
   * Drop every mirrored entry for an incident.
   *
   * Used by ONE caller (`reconcile.ts`'s stale-cursor path, T056): when the
   * local cursor points somewhere the server can no longer replay from, the
   * mirror is re-hydrated from scratch rather than patched. Deleting first is
   * what makes that a re-hydration instead of a merge of two different
   * incident cycles.
   */
  clearEntries(incidentId: string): number {
    const before = this.headSeq(incidentId);
    this.db.prepare('DELETE FROM mirror_entry WHERE incident_id = ?').run(incidentId);
    return before;
  }

  // -------------------------------------------------------------------------
  // Frame snapshot (FR-004 — the offline read)
  // -------------------------------------------------------------------------

  putFrame(row: FrameSnapshotRow): void {
    const enc = encryptPayload(
      JSON.stringify(row.frame),
      this.key(),
      row.incidentId,
      row.fetchedAt,
    );
    this.db
      .prepare(
        `INSERT INTO frame_snapshot (incident_id, as_of_seq, payload_enc, fetched_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(incident_id) DO UPDATE SET
           as_of_seq   = excluded.as_of_seq,
           payload_enc = excluded.payload_enc,
           fetched_at  = excluded.fetched_at`,
      )
      .run(row.incidentId, row.asOfSeq, enc, row.fetchedAt);
  }

  getFrame(incidentId: string): FrameSnapshotRow | undefined {
    const row = this.db
      .prepare(
        'SELECT incident_id, as_of_seq, payload_enc, fetched_at FROM frame_snapshot WHERE incident_id = ?',
      )
      .get(incidentId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    const fetchedAt = String(row.fetched_at);
    return {
      incidentId: String(row.incident_id),
      asOfSeq: Number(row.as_of_seq),
      fetchedAt,
      frame: JSON.parse(
        decryptPayload(
          Buffer.from(row.payload_enc as Uint8Array),
          this.key(),
          String(row.incident_id),
          fetchedAt,
        ),
      ) as Record<string, unknown>,
    };
  }

  // -------------------------------------------------------------------------
  // Raw capture (FR-008, FR-014)
  // -------------------------------------------------------------------------

  putCapture(row: CaptureRow): void {
    const enc = encryptPayload(JSON.stringify(row.payload), this.key(), row.id, row.createdAt);
    this.db
      .prepare(
        `INSERT INTO capture (id, incident_id, kind, created_at, redaction_count, payload_enc)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload_enc = excluded.payload_enc`,
      )
      .run(row.id, row.incidentId, row.kind, row.createdAt, row.redactionCount, enc);
  }

  getCapture(id: string): CaptureRow | undefined {
    const row = this.db
      .prepare(
        `SELECT id, incident_id, kind, created_at, redaction_count, payload_enc
           FROM capture WHERE id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    const createdAt = String(row.created_at);
    return {
      id: String(row.id),
      incidentId: String(row.incident_id),
      kind: String(row.kind),
      createdAt,
      redactionCount: Number(row.redaction_count),
      payload: JSON.parse(
        decryptPayload(Buffer.from(row.payload_enc as Uint8Array), this.key(), String(row.id), createdAt),
      ) as Record<string, unknown>,
    };
  }

  /** How many raw captures are retained. Plaintext columns only, so this works
   * WITHOUT the key — see `crypto.ts`. */
  captureCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM capture').get() as { n: number };
    return Number(row.n);
  }

  // -------------------------------------------------------------------------
  // FR-014 retention
  // -------------------------------------------------------------------------

  /**
   * The 7-day reaper. Triggered on start, hourly, and on incident close.
   *
   * ⚠️ DECIDES ON WALL-CLOCK `created_at`, NOT ELAPSED PROCESS UPTIME. A laptop
   * closed for ten days must purge on wake, and an uptime-based reaper on a
   * machine that is asleep most of the time never fires at all.
   *
   * ⚠️ A BACKWARD CLOCK JUMP MEANS "DO NOT PURGE", NEVER "PURGE EVERYTHING".
   * This is an explicit guard with an explicit test, and it is the failure mode
   * that matters: a clock that jumps forward deletes nothing it should have
   * kept, while a clock that jumps backward — a timezone fix, an NTP
   * correction, a VM restore — computes a cutoff in the future and takes the
   * whole store with it. The guard compares against the newest `created_at`
   * actually present: if the clock now reads EARLIER than the newest row, the
   * clock is wrong, not the rows.
   *
   * Ordering is copied from `voice-retention.service.ts`: bytes first, then the
   * row, then record the purge — so a crash mid-purge converges and never
   * claims data is gone while it still exists.
   */
  purgeExpiredCaptures(retentionMs: number = RETENTION_MS): PurgeReport {
    const now = this.now();
    const newest = this.db.prepare('SELECT MAX(created_at) AS m FROM capture').get() as {
      m: string | null;
    };
    if (newest.m && new Date(newest.m).getTime() > now.getTime()) {
      // The clock moved backwards. Do nothing at all, and say so.
      return { capturesPurged: 0, skippedForClockJump: true };
    }

    const cutoff = new Date(now.getTime() - retentionMs).toISOString();
    const doomed = this.db
      .prepare('SELECT MIN(created_at) AS oldest, MAX(created_at) AS newest, COUNT(*) AS n FROM capture WHERE created_at < ?')
      .get(cutoff) as { oldest: string | null; newest: string | null; n: number };

    if (!doomed.n) {
      return { capturesPurged: 0, skippedForClockJump: false };
    }

    // ONE atomic statement. `secure_delete = ON` means the bytes go with the
    // row rather than lingering in a free page.
    this.db.prepare('DELETE FROM capture WHERE created_at < ?').run(cutoff);
    // Record the purge AFTER the delete, so a crash between them re-purges
    // (harmless) rather than claiming a purge that did not happen.
    this.setMeta('lastPurgeAt', now.toISOString());

    return {
      capturesPurged: Number(doomed.n),
      ...(doomed.oldest ? { oldestPurgedAt: doomed.oldest } : {}),
      ...(doomed.newest ? { newestPurgedAt: doomed.newest } : {}),
      skippedForClockJump: false,
    };
  }

  // -------------------------------------------------------------------------
  // Change journal (FR-044/FR-045) and small metadata
  // -------------------------------------------------------------------------

  recordConfirmedChange(row: ChangeJournalRow): void {
    this.db
      .prepare(
        `INSERT INTO change_journal
           (change_id, target_path, key_path, written_value, sha256_before, sha256_after, at, edge_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(change_id) DO NOTHING`,
      )
      .run(
        row.changeId,
        row.targetPath,
        row.keyPath,
        row.writtenValue,
        row.sha256Before,
        row.sha256After,
        row.at,
        row.edgeVersion,
      );
  }

  listConfirmedChanges(): ChangeJournalRow[] {
    const rows = this.db
      .prepare(
        `SELECT change_id, target_path, key_path, written_value, sha256_before, sha256_after, at, edge_version
           FROM change_journal ORDER BY at ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      changeId: String(row.change_id),
      targetPath: String(row.target_path),
      keyPath: String(row.key_path),
      writtenValue: String(row.written_value),
      sha256Before: String(row.sha256_before),
      sha256After: String(row.sha256_after),
      at: String(row.at),
      edgeVersion: String(row.edge_version),
    }));
  }

  // -------------------------------------------------------------------------
  // Attach hosts (feature 20260905-104436, T036)
  // -------------------------------------------------------------------------

  recordAttachHost(row: AttachHostRow): void {
    this.db
      .prepare(
        `INSERT INTO attach_hosts (host_id, agent_pubkey, channel_id, display_name, created_at, verified_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(host_id) DO UPDATE SET
           agent_pubkey = excluded.agent_pubkey,
           channel_id   = excluded.channel_id,
           display_name = excluded.display_name,
           verified_at  = excluded.verified_at`,
      )
      .run(row.hostId, row.agentPubkey, row.channelId, row.displayName, row.createdAt, row.verifiedAt ?? null);
  }

  removeAttachHost(hostId: string): boolean {
    const result = this.db.prepare('DELETE FROM attach_hosts WHERE host_id = ?').run(hostId);
    return Number(result.changes) > 0;
  }

  attachHostFor(hostId: string): AttachHostRow | undefined {
    const row = this.db
      .prepare(
        'SELECT host_id, agent_pubkey, channel_id, display_name, created_at, verified_at FROM attach_hosts WHERE host_id = ?',
      )
      .get(hostId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      hostId: String(row.host_id),
      agentPubkey: String(row.agent_pubkey),
      channelId: String(row.channel_id),
      displayName: String(row.display_name),
      createdAt: String(row.created_at),
      ...(row.verified_at ? { verifiedAt: String(row.verified_at) } : {}),
    };
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  close(): void {
    this.db.close();
  }
}
