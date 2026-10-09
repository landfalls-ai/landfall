// us4-write-verbs.spec.ts — Landfall Edge T112/T113
// (`contracts/panel-daemon-ipc.md`, "Write verbs" and "Verbs that must NOT
// exist"; FR-024–FR-031).
//
// The three write-verb rules are called NON-NEGOTIABLE by T112, and each of them
// fails silently if it is ever violated:
//
//   1. NO IDENTITY FROM THE PANEL. A vote keyed on a client-supplied identity is
//      a write AS somebody else. Nothing would error — the vote would simply be
//      attributed to the wrong person, in the record that exists to say who
//      decided.
//   2. ENQUEUED, NEVER SYNCHRONOUS. A vote issued straight to the network during
//      a partition is a vote the investigator believes they cast and nobody
//      received.
//   3. ACCEPTANCE, NEVER A VERDICT. A verb that returned the server's answer
//      would be a second path by which local state becomes true, and the two
//      would disagree the first time a response was lost in flight.
//
// Plus T113's absences, which have no call site to test and so are asserted as
// properties of the surface itself.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { createWriteVerbs } from '../src/daemon/ipc/write-verbs';
import { FORBIDDEN_VERBS, WRITE_VERBS, type WriteAck } from '../src/daemon/ipc/protocol';
import { MAX_UNRESOLVED_ENTRIES, Spool } from '../src/daemon/spool/spool';

const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c4';
const KEY = 'us4-write-verb-key-0001';

function ack(value: unknown): WriteAck {
  return value as WriteAck;
}

describe('US4 panel write verbs (T112)', () => {
  let dir: string;
  let spool: Spool;
  let drains: number;
  let verbs: ReturnType<typeof createWriteVerbs>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'edge-write-verbs-'));
    spool = new Spool({ dir: join(dir, 'spool') });
    drains = 0;
    verbs = createWriteVerbs({
      spool,
      room: () => ({ incidentId: INCIDENT }),
      drain: () => {
        drains += 1;
      },
    });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('declares exactly the eight verbs the contract lists, and no others', () => {
    expect(Object.keys(verbs).sort()).toEqual([...WRITE_VERBS].sort());
  });

  // -------------------------------------------------------------------------
  // Rule 2 — enqueued, durable, and never a network call
  // -------------------------------------------------------------------------

  it('a vote is ENQUEUED and durable, not issued synchronously', async () => {
    const result = ack(
      await verbs.vote!({ proposalId: 'p-1', position: 'oppose', idempotencyKey: KEY }),
    );
    expect(result).toEqual({ outcome: 'accepted', idempotencyKey: KEY });

    // On DISK before the verb returned — `Spool.accept` fsyncs. Read from the
    // file rather than from the in-memory object, because "durable" is the
    // claim and an object in memory is not evidence for it.
    const raw = readFileSync(spool.fileFor(INCIDENT), 'utf8').trim().split('\n');
    const entry = JSON.parse(raw[raw.length - 1]!) as {
      kind: string;
      state: string;
      target?: string;
      body: Record<string, unknown>;
      idempotencyKey: string;
    };
    expect(entry).toMatchObject({ kind: 'vote', state: 'queued', target: 'p-1', idempotencyKey: KEY });

    // ⚠️ THE TARGET IS OUT OF THE BODY. `HumanVoteSchema` is `.strict()`, so a
    // `proposalId` left in the payload would make the server reject the whole
    // write — a vote that queues successfully and then 400s forever.
    expect(entry.body).not.toHaveProperty('proposalId');
    expect(entry.body).toMatchObject({ position: 'oppose' });

    // And the drain was woken AFTER the write was durable, not instead of it.
    expect(drains).toBe(1);
  });

  it('enqueues rather than issuing, even with no control plane in the process at all', () => {
    // There is no client here. If any verb reached the network, this suite
    // could not run — which is the assertion: the write path's only dependency
    // is a directory.
    expect(ack(verbs.proposeOpen!({ statement: 'the rollback did it', subject: 'cloudfront-origin', idempotencyKey: KEY })).outcome).toBe('accepted');
    expect(ack(verbs.lineClaim!({ lineKey: 'origin-pool', label: 'Origin pool', idempotencyKey: 'us4-key-lineclaim-1' })).outcome).toBe('accepted');
    expect(spool.pending(INCIDENT)).toHaveLength(2);
  });

  it('each write carries its own client-generated key, and a retry reuses it', () => {
    verbs.vote!({ proposalId: 'p-1', position: 'support', idempotencyKey: KEY });
    verbs.vote!({ proposalId: 'p-1', position: 'support', idempotencyKey: KEY });
    // Two entries queue — the spool does not dedupe, the SERVER does, on the
    // key. What matters here is that the key is preserved rather than minted
    // per attempt, because a fresh key per retry is precisely the duplicate the
    // client-supplied key exists to prevent (T035).
    expect(spool.pending(INCIDENT).every((e) => e.idempotencyKey === KEY)).toBe(true);
  });

  // -------------------------------------------------------------------------
  // Rule 1 — the panel supplies no identity
  // -------------------------------------------------------------------------

  it('REFUSES a write that names an actor — it does not silently strip it', () => {
    // `.strict()` on the shared schema is the enforcement. A stripped field
    // would leave a panel believing it voted as somebody, which is a belief
    // about identity that has to be either true or refused, never quietly
    // discarded.
    for (const field of ['humanActorId', 'agentInstanceId', 'kind', 'castVia'] as const) {
      const result = ack(
        verbs.vote!({ proposalId: 'p-1', position: 'support', idempotencyKey: KEY, [field]: 'u-someone' }),
      );
      expect(result.outcome).toBe('rejected-locally');
    }
    expect(spool.pending(INCIDENT)).toHaveLength(0);
  });

  it('no enqueued body ever contains an identity field', () => {
    verbs.vote!({ proposalId: 'p-1', position: 'support', idempotencyKey: 'us4-key-vote-2' });
    verbs.proposeOpen!({ statement: 'the rollback did it', subject: 'cloudfront-origin', idempotencyKey: 'us4-key-open-2' });
    verbs.lineClaim!({ lineKey: 'origin-pool', label: 'Origin pool', idempotencyKey: 'us4-key-claim-2' });
    for (const entry of spool.pending(INCIDENT)) {
      expect(Object.keys(entry.body)).not.toContain('humanActorId');
      expect(Object.keys(entry.body)).not.toContain('agentInstanceId');
      expect(Object.keys(entry.body)).not.toContain('kind');
      expect(Object.keys(entry.body)).not.toContain('castVia');
    }
  });

  // -------------------------------------------------------------------------
  // Rule 3 — acceptance, never a verdict
  // -------------------------------------------------------------------------

  it('returns acceptance and NOTHING that could be read as a server verdict', () => {
    const result = ack(verbs.vote!({ proposalId: 'p-1', position: 'oppose', idempotencyKey: KEY }));
    expect(Object.keys(result).sort()).toEqual(['idempotencyKey', 'outcome']);
    // Nothing named like a verdict, a state or a sequence — the proposal's
    // outcome arrives through the mirror, which is the one path by which state
    // becomes true.
    for (const forbidden of ['verdict', 'proposalState', 'state', 'seq', 'accepted', 'tally']) {
      expect(result).not.toHaveProperty(forbidden);
    }
  });

  // -------------------------------------------------------------------------
  // The honest refusals
  // -------------------------------------------------------------------------

  it('refuses locally, with a reason, when no incident has been joined', () => {
    const detached = createWriteVerbs({ spool, room: () => undefined, drain: () => undefined });
    const result = ack(detached.vote!({ proposalId: 'p-1', position: 'support', idempotencyKey: KEY }));
    expect(result.outcome).toBe('rejected-locally');
    expect(result.reason).toContain('join a war room');
  });

  it('REFUSES rather than drops when the spool is full, and says which bound', () => {
    // Worse here than for a capture, and worth its own case: a vote nobody
    // knows was lost is a decision taken by a majority that did not exist.
    const tiny = new Spool({ dir: join(dir, 'tiny'), maxUnresolvedEntries: 1 });
    const bounded = createWriteVerbs({ spool: tiny, room: () => ({ incidentId: INCIDENT }), drain: () => undefined });
    expect(ack(bounded.vote!({ proposalId: 'p-1', position: 'support', idempotencyKey: 'us4-key-a1' })).outcome).toBe('accepted');
    const refused = ack(bounded.vote!({ proposalId: 'p-1', position: 'oppose', idempotencyKey: 'us4-key-b1' }));
    expect(refused.outcome).toBe('rejected-locally');
    expect(refused.reason).toContain('spool is full');
    // The real bound is an order of magnitude above a whole incident's volume;
    // the one above is a fixture, and this keeps the two from being confused.
    expect(MAX_UNRESOLVED_ENTRIES).toBeGreaterThan(10_000);
  });

  it('the not-yet-built verbs refuse honestly instead of being absent or faked', () => {
    // `read-verbs.ts` records the reasoning this follows: an absent verb answers
    // `-32601 unknown method`, which a panel cannot tell from "this daemon is
    // broken". And a verb that PRETENDED to work would queue a hand-off the
    // investigator believes they made, against a route that does not exist, to
    // 404 until the retention window drops it.
    const result = ack(verbs.lineTransferConfirm!({ idempotencyKey: KEY }));
    expect(result.outcome).toBe('rejected-locally');
    expect(result.reason).toContain('not available yet');
    expect(spool.pending(INCIDENT)).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // attach/detach — the two verbs that became REAL, and the boundary they keep
  // -------------------------------------------------------------------------

  describe('attach and detach (FR-033)', () => {
    let attached: string[];
    let detached: string[];
    let wired: ReturnType<typeof createWriteVerbs>;

    beforeEach(() => {
      attached = [];
      detached = [];
      wired = createWriteVerbs({
        spool,
        room: () => ({ incidentId: INCIDENT }),
        drain: () => undefined,
        attachHarness: (harnessId) => {
          attached.push(harnessId);
          return { outcome: 'attached', detail: '/tmp/ws/.claude/settings.json' };
        },
        detachHarness: (harnessId) => {
          detached.push(harnessId);
          return { outcome: 'detached' };
        },
      });
    });

    it('attaches claude-code for real, and does NOT enqueue anything', () => {
      // ⚠️ THE ONE WRITE VERB THAT DOES NOT SPOOL, and deliberately so. Rule 2 is
      // about writes that become part of the INCIDENT RECORD; this changes a
      // file on this laptop and has no destination a spool could deliver it to.
      const result = ack(wired.attach!({ idempotencyKey: KEY, harnessId: 'claude-code', tier: 'default' }));
      expect(result).toEqual({ outcome: 'accepted', idempotencyKey: KEY });
      expect(attached).toEqual(['claude-code']);
      expect(spool.pending(INCIDENT)).toHaveLength(0);
    });

    it('treats an already-installed hook as accepted, not as an error', () => {
      const idempotent = createWriteVerbs({
        spool,
        room: () => ({ incidentId: INCIDENT }),
        drain: () => undefined,
        attachHarness: () => ({ outcome: 'already-attached' }),
      });
      expect(ack(idempotent.attach!({ idempotencyKey: KEY, harnessId: 'claude-code' })).outcome).toBe(
        'accepted',
      );
    });

    it('REFUSES every other harness by name rather than silently no-opping', () => {
      // Codex's hook subsystem is feature-flagged off and Cursor's registration
      // has never been round-tripped by this code. An `accepted` for either would
      // put the panel on a tier the daemon cannot execute.
      for (const harnessId of ['codex', 'cursor', 'vscode', '']) {
        const result = ack(wired.attach!({ idempotencyKey: KEY, harnessId }));
        expect(result.outcome).toBe('rejected-locally');
        expect(result.reason).toContain('only claude-code');
      }
      expect(attached).toEqual([]);
    });

    it('refuses a tier it cannot actually deliver', () => {
      // What this installs is the DEFAULT tier's capture hook. `full` needs the
      // editor-spawned ACP process and `minimum` needs an MCP registration.
      for (const tier of ['full', 'minimum'] as const) {
        const result = ack(wired.attach!({ idempotencyKey: KEY, harnessId: 'claude-code', tier }));
        expect(result.outcome).toBe('rejected-locally');
        expect(result.reason).toContain(tier);
      }
      expect(attached).toEqual([]);
    });

    it('refuses honestly when the daemon supplied no installer at all', () => {
      // The stub's successor: absent capability is REPORTED, never a no-op that
      // reads as success.
      const result = ack(verbs.attach!({ idempotencyKey: KEY, harnessId: 'claude-code' }));
      expect(result.outcome).toBe('rejected-locally');
      expect(result.reason).toContain('cannot write harness configuration');
    });

    it('reports a failed write as a local rejection carrying the reason', () => {
      const broken = createWriteVerbs({
        spool,
        room: () => ({ incidentId: INCIDENT }),
        drain: () => undefined,
        attachHarness: () => ({ outcome: 'failed', detail: 'the capture bridge is not built' }),
      });
      const result = ack(broken.attach!({ idempotencyKey: KEY, harnessId: 'claude-code' }));
      expect(result.outcome).toBe('rejected-locally');
      expect(result.reason).toBe('the capture bridge is not built');
    });

    it('detaches, and treats an already-absent hook as accepted', () => {
      expect(ack(wired.detach!({ idempotencyKey: KEY, harnessId: 'claude-code' })).outcome).toBe(
        'accepted',
      );
      expect(detached).toEqual(['claude-code']);

      const already = createWriteVerbs({
        spool,
        room: () => ({ incidentId: INCIDENT }),
        drain: () => undefined,
        detachHarness: () => ({ outcome: 'not-installed' }),
      });
      // Detaching something already detached is the state the caller asked for.
      expect(ack(already.detach!({ idempotencyKey: KEY, harnessId: 'claude-code' })).outcome).toBe(
        'accepted',
      );
    });
  });

  // -------------------------------------------------------------------------
  // Rule 4 — nothing a person typed is spooled unredacted (FR-009, SC-007)
  // -------------------------------------------------------------------------
  //
  // ⚠️ EVERY ASSERTION HERE READS THE SPOOL FILE'S BYTES, for the reason
  // `us2-redaction.spec.ts` states for the capture path: FR-009's guarantee is
  // *"removed on the investigator's machine BEFORE anything is sent"*, and a
  // test that only checked the in-memory entry would pass for an implementation
  // that redacts on the way out — which is genuinely wrong, because a spool
  // entry can sit through a crash, a restart and a reboot before it publishes.
  //
  // The corpus is `quickstart.md` §9's, in shape. Fake values; nothing here is
  // or has ever been a live credential.
  describe('rule 4: free text a responder typed (FR-009)', () => {
    const FAKE_PG_URL = 'postgres://svc:hunter2CorrectHorse@db.internal:5432/orders';
    const FAKE_GH_PAT = 'ghp_qFVn0Xk3Lp8ZzR2bWc7YtJd4MsE6HgAa1BcD';
    const FAKE_ASSIGNMENT = 'api_secret=7f3a9c1e5b2d8046';

    const spoolBytes = (): string => {
      try {
        return readFileSync(spool.fileFor(INCIDENT), 'utf8');
      } catch {
        return '';
      }
    };

    it('never writes a VOTE REASON’s credential to the spool file', () => {
      // The finding this rule exists for: a responder pastes a connection
      // string out of the terminal while explaining why they are voting
      // against, and every current participant sees the password live.
      const result = ack(
        verbs.vote!({
          proposalId: 'p-1',
          position: 'oppose',
          reason: `the replica is fine — I checked ${FAKE_PG_URL}`,
          idempotencyKey: KEY,
        }),
      );
      expect(result.outcome).toBe('accepted');

      expect(spoolBytes()).not.toContain('hunter2CorrectHorse');
      const [entry] = spool.pending(INCIDENT);
      expect(String(entry!.body.reason)).toContain('[redacted]');
      // The surrounding words survive — the point is a legible timeline, not a
      // blanked one, which is what the ported replacements are shaped for.
      expect(String(entry!.body.reason)).toContain('the replica is fine');
      // And the write is still the write: the position is untouched.
      expect(entry!.body.position).toBe('oppose');
    });

    it('never writes a PROPOSAL STATEMENT’s credential to the spool file', () => {
      const result = ack(
        verbs.proposeOpen!({
          statement: `the worker reads ${FAKE_ASSIGNMENT} from its env and 500s`,
          subject: 'checkout-api',
          idempotencyKey: 'us4-key-redact-open',
        }),
      );
      expect(result.outcome).toBe('accepted');

      expect(spoolBytes()).not.toContain('7f3a9c1e5b2d8046');
      const [entry] = spool.pending(INCIDENT);
      expect(String(entry!.body.statement)).toContain('[redacted]');
      // The SUBJECT is deliberately untouched: it is the identifier the
      // arbitration and FR-031's targeting match on by exact equality.
      expect(entry!.body.subject).toBe('checkout-api');
    });

    it('never writes a LINE LABEL’s credential to the spool file', () => {
      const result = ack(
        verbs.lineClaim!({
          lineKey: 'db/replica',
          label: `replica lag, repo token ${FAKE_GH_PAT}`,
          idempotencyKey: 'us4-key-redact-claim',
        }),
      );
      expect(result.outcome).toBe('accepted');

      expect(spoolBytes()).not.toContain(FAKE_GH_PAT);
      const [entry] = spool.pending(INCIDENT);
      expect(String(entry!.body.label)).toContain('[redacted]');
      expect(entry!.body.lineKey).toBe('db/replica');
    });

    it('TELLS the responder what it removed, and only when it removed something', () => {
      // `redact.ts`'s second earned behaviour: redaction never silently
      // rewrites what somebody wrote. Without this the investigator sees
      // `[redacted]` appear in the room and has no idea it was their own
      // daemon that did it.
      const dirty = ack(
        verbs.vote!({ proposalId: 'p-1', position: 'support', reason: `see ${FAKE_PG_URL}`, idempotencyKey: 'us4-key-told-1' }),
      );
      expect(dirty.redactionCount).toBeGreaterThan(0);

      // And the ordinary case keeps rule 3's two-field shape — a counter that
      // was always there would read as a field of the ack rather than as news.
      const clean = ack(
        verbs.vote!({ proposalId: 'p-1', position: 'support', reason: 'the graphs agree', idempotencyKey: 'us4-key-told-2' }),
      );
      expect(Object.keys(clean).sort()).toEqual(['idempotencyKey', 'outcome']);
    });

    it('never puts the removed value in the ACK, not even when it refuses', () => {
      // An ack is something the panel logs. `EdgeRedactionViolation`'s rule
      // applies to every path out of here: name the class, never the value.
      const results = [
        ack(verbs.vote!({ proposalId: 'p-1', position: 'support', reason: `see ${FAKE_PG_URL}`, idempotencyKey: 'us4-key-quiet-1' })),
        ack(verbs.vote!({ proposalId: 'p-1', position: 'support', reason: `see ${FAKE_PG_URL}`, kind: 'member', idempotencyKey: 'us4-key-quiet-2' })),
      ];
      for (const result of results) {
        expect(JSON.stringify(result)).not.toContain('hunter2CorrectHorse');
      }
    });

    it('leaves a clean write byte-identical — redaction is not a rewrite', () => {
      // The regression this guards: a redaction pass that normalized,
      // re-encoded or trimmed every body would corrupt writes nobody asked it
      // to touch, and the damage would be invisible until somebody read the
      // timeline.
      verbs.proposeOpen!({
        statement: 'the origin rollback broke the CDN — 5xx started 14:02',
        subject: 'cloudfront/origin',
        idempotencyKey: 'us4-key-untouched',
      });
      const [entry] = spool.pending(INCIDENT);
      expect(entry!.body).toEqual({
        statement: 'the origin rollback broke the CDN — 5xx started 14:02',
        subject: 'cloudfront/origin',
        idempotencyKey: 'us4-key-untouched',
      });
    });
  });

  it('a rejection never echoes the params back', () => {
    // A params echo on a write verb would put a vote's reason text — a
    // teammate's words about an incident — into an error path that gets logged.
    const secret = 'the outage was caused by ZZSECRETPHRASE';
    const result = ack(verbs.vote!({ proposalId: 'p-1', position: 'support', reason: secret, kind: 'member', idempotencyKey: KEY }));
    expect(result.outcome).toBe('rejected-locally');
    expect(JSON.stringify(result)).not.toContain('ZZSECRETPHRASE');
  });
});

describe('US4: verbs that must NOT exist (T113)', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'daemon', 'ipc', 'write-verbs.ts'), 'utf8');
  const verbs = createWriteVerbs({
    spool: new Spool({ dir: mkdtempSync(join(tmpdir(), 'edge-forbidden-')) }),
    room: () => undefined,
    drain: () => undefined,
  });

  it('none of the forbidden verb names is implemented', () => {
    for (const name of FORBIDDEN_VERBS) {
      expect(Object.keys(verbs)).not.toContain(name);
      expect(WRITE_VERBS as readonly string[]).not.toContain(name);
    }
  });

  it('no verb returns a token or a credential', () => {
    // The panel authenticates to the daemon by FILESYSTEM PERMISSION, not by
    // holding a secret (§6.1.1's rule, kept). `WriteAck` has exactly three
    // fields and none of them could carry one — asserted on a real response
    // rather than on the type, because a type is erased at runtime.
    const result = ack(verbs.vote!({ proposalId: 'p-1', position: 'support', idempotencyKey: KEY }));
    for (const key of Object.keys(result)) {
      expect(key).not.toMatch(/token|secret|credential|authorization|bearer|session/i);
    }
    expect(source).not.toMatch(/getAccessToken|accessToken|Authorization/);
  });

  it('no verb executes a command, spawns a process, or writes a harness config', () => {
    // Daemon-internal, JOURNALED operations (`data-model.md` §11) — never
    // panel-callable. Asserted against the source with comments stripped, so
    // the paragraph explaining the rule cannot satisfy a grep for the rule.
    const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
    for (const forbidden of ['child_process', 'execSync', 'spawnSync', 'spawn(', 'exec(', 'writeFileSync', 'node:fs']) {
      expect(code).not.toContain(forbidden);
    }
  });

  it('no verb bypasses the guardrail PDP or answers a permission request', () => {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
    for (const forbidden of ['request_permission', 'requestPermission', 'guardrail', 'allowAction']) {
      expect(code).not.toContain(forbidden);
    }
  });
});
