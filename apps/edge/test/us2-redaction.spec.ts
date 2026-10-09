// us2-redaction.spec.ts — FR-009 / SC-007 (Landfall Edge T058; quickstart.md §9).
//
// ⚠️ THE ASSERTION IS AGAINST THE OUTBOUND SPOOL FILE ON DISK, NOT AGAINST WHAT
// A SERVER RECEIVED. FR-009's guarantee is specific about where it holds:
// *"removed on the investigator's machine BEFORE anything is sent."* A test that
// only checked the server side would pass for an implementation that redacts at
// publish time — and that implementation is genuinely wrong, because a spool
// entry can sit through a crash, a restart and a reboot before it publishes, so
// the raw credential would have been durably on disk the whole time. So this
// reads the bytes of the `.jsonl` file.
//
// ⚠️ AND IT ASSERTS THE DROP RULE, WHICH IS THE HALF MOST LIKELY TO BE BUILT AS
// A STUB. FR-009's settled decision (Clarifications 2026-08-31; T010(b)) is that
// an entry redacted past the meaningfulness threshold is DROPPED, not published.
// Three things must all hold, and a published stub or a silent drop each fails
// one of them: the entry never reaches the spool, the RAW entry is still in the
// local capture store (it is a publication decision, not a retention one), and
// the drop is COUNTED and readable through the daemon's `status`.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { CapturePipeline } from '../src/daemon/capture/pipeline';
import type { HarnessEvent } from '../src/daemon/capture/classify';
import { MirrorStore } from '../src/daemon/mirror/store';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { Spool } from '../src/daemon/spool/spool';
import { EdgeDaemon } from '../src/daemon/main';
import type { StatusResult } from '../src/daemon/ipc/protocol';

/** The corpus quickstart.md §9 names, verbatim in shape. Fake values — nothing
 * here is or has ever been a live credential. */
const FAKE_AWS_KEY = 'AKIAIOSFODNN7EXAMPLE';
const FAKE_BEARER = 'Bearer eyJhbGciOiJIUzI1NiJ9.ZmFrZS1wYXlsb2Fk.c2lnbmF0dXJl';
const FAKE_PG_URL = 'postgres://landfall:hunter2correcthorse@db.internal:5432/incidents';
const FAKE_PEM =
  '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAxxxxxxxxxxxxxxxxxxxx\n-----END RSA PRIVATE KEY-----';

const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';

describe('US2: secrets are removed on the investigator machine before anything is sent (FR-009, SC-007)', () => {
  let dir: string;
  let store: MirrorStore;
  let spool: Spool;
  let pipeline: CapturePipeline;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-us2-redaction-');
    store = new MirrorStore({
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
    });
    spool = new Spool({ dir: join(dir, 'spool') });
    pipeline = new CapturePipeline({
      store,
      spool,
      incidentId: () => INCIDENT,
    });
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const spoolBytes = (): string => {
    try {
      return readFileSync(spool.fileFor(INCIDENT), 'utf8');
    } catch {
      return '';
    }
  };

  const capture = async (event: HarnessEvent): Promise<void> => {
    pipeline.offer(event);
    await pipeline.drain();
  };

  it('never writes a fake AWS key, a bearer token, a postgres password or a PEM body to the spool file', async () => {
    // One command per secret family, each with enough surrounding context that
    // the entry stays meaningful after redaction — the drop rule is asserted
    // separately below, and an entry that is dropped would prove nothing here.
    await capture({
      host: 'claude-code',
      event: 'PostToolUse',
      toolName: 'Bash',
      command: `aws sts get-caller-identity --profile prod # ${FAKE_AWS_KEY}`,
      output: 'ok',
    });
    await capture({
      host: 'claude-code',
      event: 'PostToolUse',
      toolName: 'Bash',
      command: `curl -H "Authorization: ${FAKE_BEARER}" https://api.internal/health`,
      output: 'ok',
    });
    await capture({
      host: 'claude-code',
      event: 'PostToolUse',
      toolName: 'Bash',
      command: `psql ${FAKE_PG_URL} -c 'select count(*) from incidents'`,
      output: 'ok',
    });
    await capture({
      host: 'claude-code',
      event: 'PostToolUse',
      toolName: 'Read',
      path: '/etc/landfall/tls.key',
      output: FAKE_PEM,
    });

    const bytes = spoolBytes();
    expect(bytes.length).toBeGreaterThan(0);

    // The SECRET halves. Each is checked on its own so a failure names which
    // family leaked rather than "something leaked".
    expect(bytes).not.toContain(FAKE_AWS_KEY);
    expect(bytes).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(bytes).not.toContain('hunter2correcthorse');
    expect(bytes).not.toContain('MIIEowIBAAKCAQEA');
  });

  it('LAYER 1: a secret in a command argument never enters the pipeline at all, so there is nothing to redact', async () => {
    // ⚠️ THIS IS THE GUARANTEE SC-007 ACTUALLY RESTS ON, and it is stronger than
    // the redaction layer above it. `classify.ts` reads the command's FIRST
    // TOKEN and discards the rest, because the rest is where a `--profile`, a
    // signed URL or an inline password lives. So the correct outcome here is
    // NOT "redacted: true" — it is that the value never existed downstream, and
    // the entry is honestly marked as having had nothing removed.
    await capture({
      host: 'claude-code',
      event: 'PostToolUse',
      toolName: 'Bash',
      command: `aws s3 ls s3://landfall-incident-artifacts --profile ${FAKE_AWS_KEY}`,
      output: 'ok',
    });

    const entries = spool.pending(INCIDENT);
    expect(entries).toHaveLength(1);
    expect(String(entries[0]!.body.summary)).not.toContain(FAKE_AWS_KEY);
    // Honest, not defensive: nothing was removed because nothing arrived.
    expect(entries[0]!.body.redacted).toBe(false);
    expect(entries[0]!.body.redactionCount).toBe(0);
    expect(spoolBytes()).not.toContain(FAKE_AWS_KEY);
  });

  it('LAYER 2: when a secret arrives in a field that DOES travel, it is removed and the responder is told', async () => {
    // `resource` is one of the few fields classification carries forward, so
    // this is the case the regex layer exists for. `redact.go`'s second earned
    // behaviour applies: TELL THE RESPONDER. An over-aggressive redactor has to
    // be visible, not a mystery about why a teammate's entry reads oddly.
    await capture({
      host: 'claude-code',
      event: 'PostToolUse',
      toolName: 'Query',
      resource: `postgres://landfall:hunter2correcthorse@db.internal:5432/incidents`,
      output: 'ok',
    });

    const entries = spool.pending(INCIDENT);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.body.redacted).toBe(true);
    expect(entries[0]!.body.redactionCount).toBeGreaterThan(0);
    expect(String(entries[0]!.body.summary)).toContain('[redacted]');
    expect(spoolBytes()).not.toContain('hunter2correcthorse');
  });

  it('redacts a REF, not only the summary text — the half that is easy to forget', async () => {
    // `redact.go`'s `anyRedacted` in its own words: "a hand-off's TEXT can be
    // perfectly clean while a ref carries a URL with inline credentials, and
    // checking only the text reports 'nothing was altered' to a responder whose
    // password was just rewritten." Here the CLEAN half is the command and the
    // dirty half is the resource the classifier lifts into an entity hint.
    await capture({
      host: 'cursor',
      event: 'afterShellExecution',
      command: 'kubectl get pods -n prod',
      resource: FAKE_PG_URL,
      output: 'ok',
    });

    const bytes = spoolBytes();
    expect(bytes).not.toContain('hunter2correcthorse');
  });

  describe('the drop rule (FR-009, settled in T010(b))', () => {
    /** An event whose ONLY content is a credential: after redaction there is
     * nothing left that says what was investigated. */
    const allSecret: HarnessEvent = {
      host: 'claude-code',
      event: 'PostToolUse',
      toolName: 'Bash',
      command: `${FAKE_AWS_KEY} ${FAKE_AWS_KEY}`,
      output: '',
    };

    it('never lets an over-redacted entry reach the outbound spool at all', async () => {
      await capture(allSecret);
      expect(spool.pending(INCIDENT)).toHaveLength(0);
      // Not merely "no entry": no FILE either, since nothing was ever accepted.
      expect(spoolBytes()).toBe('');
    });

    it('KEEPS the raw entry in the local capture store — it is a publication decision, not a retention one', async () => {
      await capture(allSecret);
      expect(store.captureCount()).toBe(1);
    });

    it('emits no stub in place of the dropped entry', async () => {
      await capture(allSecret);
      // A stub would be an entry whose summary is nothing but markers. The
      // decision is explicitly that a meaningless entry on a shared timeline is
      // worse than its absence, so there must be NOTHING, not a placeholder.
      expect(spool.all(INCIDENT)).toHaveLength(0);
    });

    it('counts the drop and names the rule that made it', async () => {
      await capture(allSecret);
      const stats = pipeline.stats;
      expect(stats.droppedOverRedacted).toBe(1);
      expect(stats.spooled).toBe(0);
      // The rule id is what makes "the redactor is too aggressive" actionable.
      expect(stats.meaningfulnessRuleId).toBe('edge.capture.meaningfulness.v1');
      expect(pipeline.recentDrops[0]!.condition).toBeDefined();
    });

    it('surfaces the drop through the daemon status verb — a silent drop is the failure', async () => {
      // Through the REAL daemon, not the pipeline in isolation: the requirement
      // is that the INVESTIGATOR can see it, and the panel reads `status`.
      const daemon = new EdgeDaemon({
        socketPath: join(dir, 'run', 'd.sock'),
        lockPath: join(dir, 'run', 'd.pid'),
        dbPath: join(dir, 'mirror', 'd.db'),
        spoolDir: join(dir, 'spool-d'),
        keyStore: new InMemoryMirrorKeyStore(),
      });
      try {
        await daemon.start();
        await daemon.joinRoom({
          apiBase: 'http://127.0.0.1:1',
          slug: 'stub-org',
          incidentId: INCIDENT,
          accessToken: 't',
          agentInstanceId: 'agent-1',
        });
        daemon.onHookEvent('claude-code', 'PostToolUse', {
          tool_name: 'Bash',
          tool_input: { command: `${FAKE_AWS_KEY} ${FAKE_AWS_KEY}` },
          tool_response: '',
        });
        await daemon.capture.drain();

        const status = daemon.status() as StatusResult;
        expect(status.capture.droppedOverRedacted).toBe(1);
        expect(status.capture.spooled).toBe(0);
        expect(status.capture.meaningfulnessRuleId).toBe('edge.capture.meaningfulness.v1');
      } finally {
        await daemon.stop();
      }
    });
  });
});
