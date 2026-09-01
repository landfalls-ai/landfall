// mirror-encryption.spec.ts — Landfall Edge T029.
//
// quickstart.md §9's check, automated: `strings <edge-state-dir>/*.db | grep
// '<phrase from a captured entry>'` must return NO MATCH.
//
// ⚠️ A PLAINTEXT HIT HERE MEANS SOMEBODY REACHED FOR `PRAGMA key` AND BELIEVED
// IT WORKED. That is the specific regression this file exists to catch, and it
// is not hypothetical: verified on Node 22.23.1, `node:sqlite` ACCEPTS
// `PRAGMA key`, SILENTLY IGNORES IT, and leaves a file whose header is still
// `SQLite format 3.`. The result is a database that everybody downstream treats
// as encrypted and that anybody with the file can read — worse than no
// encryption, because it is encryption people have stopped worrying about.
//
// The test reads the raw FILE BYTES rather than querying the database, because
// querying it would go through the decryption path and prove nothing about what
// is on disk.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import {
  InMemoryMirrorKeyStore,
  MIRROR_CRYPTO,
  MirrorDecryptError,
  MirrorKeyUnavailableError,
  decryptPayload,
  encryptPayload,
  rowAad,
} from '../src/daemon/mirror/crypto';
import { MirrorStore } from '../src/daemon/mirror/store';

const INCIDENT = '0199a0f0-0000-7000-8000-000000000001';
/** A phrase distinctive enough that a substring hit cannot be a coincidence. */
const PHRASE = 'zebra-cardamom-lighthouse-47';

describe('the mirror file carries no plaintext payload', () => {
  let dir: string;
  let store: MirrorStore;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-crypt-');
    store = new MirrorStore({
      dbPath: join(dir, 'mirror', 'workspace.db'),
      keyStore: new InMemoryMirrorKeyStore(),
    });
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('does not contain a captured phrase anywhere in the raw bytes', () => {
    store.putCapture({
      id: '0199a0f0-0000-7000-8000-00000000000a',
      incidentId: INCIDENT,
      kind: 'command',
      createdAt: '2026-08-31T10:00:00.000Z',
      redactionCount: 0,
      payload: { summary: `investigated ${PHRASE} on the checkout path` },
    });
    // Round-trip first, so a false pass from "nothing was written" is
    // impossible.
    expect(store.getCapture('0199a0f0-0000-7000-8000-00000000000a')?.payload).toEqual({
      summary: `investigated ${PHRASE} on the checkout path`,
    });

    store.close();
    for (const suffix of ['', '-wal', '-shm']) {
      let bytes: Buffer;
      try {
        bytes = readFileSync(`${store.path}${suffix}`);
      } catch {
        continue; // -wal/-shm may already be checkpointed away
      }
      // The WAL is the file people forget: a payload can be durable there
      // before it reaches the main database.
      expect(bytes.includes(Buffer.from(PHRASE, 'utf8'))).toBe(false);
      expect(bytes.includes(Buffer.from(PHRASE, 'utf16le'))).toBe(false);
    }
    // Reopen so afterEach's close() has something to close.
    store = new MirrorStore({
      dbPath: store.path,
      keyStore: new InMemoryMirrorKeyStore(),
    });
  });

  it('does not contain a mirrored timeline payload either', () => {
    store.putEntry({
      seq: 9,
      incidentId: INCIDENT,
      type: 'edge.finding',
      actor: { displayName: 'Dana', kind: 'member' },
      payload: { text: `the root cause is ${PHRASE}` },
      createdAt: '2026-08-31T10:00:00.000Z',
    });
    store.close();
    expect(readFileSync(store.path).includes(Buffer.from(PHRASE, 'utf8'))).toBe(false);
    store = new MirrorStore({ dbPath: store.path, keyStore: new InMemoryMirrorKeyStore() });
  });

  it('KEEPS the reaper columns readable — that is the design, not a leak', () => {
    // `id`, `created_at`, `incident_id`, `kind` and `redaction_count` are
    // deliberately plaintext so the 7-day reaper and the offline queue work
    // WITHOUT the key. Asserting it here stops a well-meant "encrypt everything"
    // change from silently making the purge dependent on the Keychain.
    store.putCapture({
      id: 'capture-plain-id',
      incidentId: INCIDENT,
      kind: 'command',
      createdAt: '2026-08-31T10:00:00.000Z',
      redactionCount: 0,
      payload: { summary: PHRASE },
    });
    store.close();
    const bytes = readFileSync(store.path);
    expect(bytes.includes(Buffer.from('capture-plain-id', 'utf8'))).toBe(true);
    expect(bytes.includes(Buffer.from('2026-08-31T10:00:00.000Z', 'utf8'))).toBe(true);
    store = new MirrorStore({ dbPath: store.path, keyStore: new InMemoryMirrorKeyStore() });
  });

  it('does not reach for PRAGMA key, PRAGMA cipher or PRAGMA rekey', () => {
    // A grep on the source, because the failure is a future edit rather than a
    // current behaviour, and `node:sqlite` would ACCEPT the pragma without
    // complaint — so no runtime assertion could catch it.
    const source = readFileSync(
      join(__dirname, '..', 'src', 'daemon', 'mirror', 'store.ts'),
      'utf8',
    );
    // Only what is actually EXECUTED. This file's own header names
        // `PRAGMA key` in prose precisely to warn against it, and a grep that
        // could not tell the warning from the crime would make the warning
        // unwritable.
        const executed = (source.match(/exec\('PRAGMA ([a-z_]+)/gi) ?? []).map((m) =>
      m.toLowerCase().replace(/^exec\('pragma /, ''),
    );
    // An ALLOW-LIST, not a deny-list. `foreign_keys` contains "key", and a
    // substring deny-list would either fail on it or be weakened until it
    // stopped catching `PRAGMA key` too. Naming what may run says the same
    // thing without that trap, and a new pragma has to be added here
    // deliberately.
    expect(executed.sort()).toEqual(['foreign_keys', 'journal_mode', 'secure_delete', 'synchronous']);
  });
});

describe('AES-256-GCM row encryption', () => {
  const key = Buffer.alloc(MIRROR_CRYPTO.KEY_BYTES, 7);

  it('round-trips with the row AAD', () => {
    const stored = encryptPayload('{"a":1}', key, 'row-1', '2026-08-31T10:00:00.000Z');
    expect(decryptPayload(stored, key, 'row-1', '2026-08-31T10:00:00.000Z')).toBe('{"a":1}');
  });

  it('uses a FRESH nonce per row — a repeated (key, nonce) in GCM is catastrophic', () => {
    // Not "degrades gracefully": a repeat leaks the XOR of the two plaintexts
    // and the authentication key. Two encryptions of identical input must
    // therefore differ.
    const a = encryptPayload('same', key, 'row-1', '2026-08-31T10:00:00.000Z');
    const b = encryptPayload('same', key, 'row-1', '2026-08-31T10:00:00.000Z');
    expect(a.equals(b)).toBe(false);
    expect(a.subarray(0, MIRROR_CRYPTO.NONCE_BYTES).equals(b.subarray(0, MIRROR_CRYPTO.NONCE_BYTES))).toBe(
      false,
    );
  });

  it('REFUSES a row that was moved to another id or backdated', () => {
    // This is what `(id, created_at)` as AAD buys. Both columns are plaintext,
    // so an attacker can read them — but they cannot move row A's ciphertext
    // onto row B, or backdate a row past the 7-day reaper, without the tag
    // failing.
    const stored = encryptPayload('secret body', key, 'row-1', '2026-08-31T10:00:00.000Z');
    expect(() => decryptPayload(stored, key, 'row-2', '2026-08-31T10:00:00.000Z')).toThrow(
      MirrorDecryptError,
    );
    expect(() => decryptPayload(stored, key, 'row-1', '2020-01-01T00:00:00.000Z')).toThrow(
      MirrorDecryptError,
    );
  });

  it('REFUSES a tampered ciphertext rather than returning partial plaintext', () => {
    const stored = encryptPayload('secret body', key, 'row-1', '2026-08-31T10:00:00.000Z');
    stored[stored.length - 1] ^= 0xff;
    expect(() => decryptPayload(stored, key, 'row-1', '2026-08-31T10:00:00.000Z')).toThrow(
      MirrorDecryptError,
    );
  });

  it('never puts row content in an error message', () => {
    const stored = encryptPayload(PHRASE, key, 'row-1', '2026-08-31T10:00:00.000Z');
    try {
      decryptPayload(stored, key, 'row-2', '2026-08-31T10:00:00.000Z');
      throw new Error('expected a refusal');
    } catch (error) {
      expect((error as Error).message).not.toContain(PHRASE);
      expect((error as Error).message).not.toContain('row-1');
    }
  });

  it('refuses a key of the wrong length rather than deriving one', () => {
    // Silently stretching a short key would be the same class of bug as
    // PRAGMA key: something that appears to work.
    expect(() => encryptPayload('x', Buffer.alloc(16), 'r', 't')).toThrow(MirrorKeyUnavailableError);
    expect(() => new InMemoryMirrorKeyStore(Buffer.alloc(16))).toThrow(MirrorKeyUnavailableError);
  });

  it('binds the AAD to both columns, in a form a reader can check', () => {
    expect(rowAad('row-1', '2026-08-31T10:00:00.000Z').toString()).toBe(
      'row-1\u0000' + '2026-08-31T10:00:00.000Z',
    );
    // NUL-separated, not space-separated: a printable separator would let a
    // crafted id produce the same AAD as a different (id, created_at) pair,
    // and two different rows sharing one AAD is exactly what it exists to
    // prevent.
    expect(rowAad('a b', 'c').equals(rowAad('a', 'b c'))).toBe(false);
  });
});
