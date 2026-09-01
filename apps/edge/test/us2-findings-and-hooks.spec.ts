// us2-findings-and-hooks.spec.ts — the deliberate-finding path (T073), the two
// edge cases spec.md:220/221 name (T076), and the Default-tier hook adapters
// (T066).
//
// Grouped in one file because they are the three halves of "what actually feeds
// the timeline" that the five requirement-named specs do not cover directly:
// FR-012's deliberate proposal, the per-incident isolation an investigator in
// two war rooms depends on, and the per-host normalization T003 proved is
// necessary rather than assumed.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { proposeFinding } from '../src/daemon/capture/finding';
import { CapturePipeline } from '../src/daemon/capture/pipeline';
import { normalizeHookEvent, readCodexHooksFlag } from '../src/daemon/capture/hooks';
import { MirrorStore } from '../src/daemon/mirror/store';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { Spool } from '../src/daemon/spool/spool';

const INCIDENT_A = '0199a0f0-0000-7000-8000-0000000000aa';
const INCIDENT_B = '0199a0f0-0000-7000-8000-0000000000bb';

describe('US2: an agent deliberately proposes a finding (FR-012, US2 AS4)', () => {
  let dir: string;
  let spool: Spool;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-us2-finding-');
    spool = new Spool({ dir: join(dir, 'spool') });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('carries the confidence level and the artifacts it examined', () => {
    const result = proposeFinding(spool, {
      incidentId: INCIDENT_A,
      text: 'the origin pool started returning 5xx immediately after the 14:02 rollback',
      confidence: 'high',
      artifacts: [
        { sourceType: 'telemetry', sourceSeq: 41, quote: 'origin_5xx 0.4% → 31% at 14:02Z' },
        { sourceType: 'artifact', quote: 'deploy log: rolled back origin config a1b2c3d' },
      ],
    });

    expect(result.outcome).toBe('accepted');
    const entry = spool.pending(INCIDENT_A)[0]!;
    expect(entry.body.kind).toBe('finding');
    expect(entry.body.confidence).toBe('high');
    expect((entry.body.provenance as unknown[]).length).toBe(2);
  });

  it('passes the SAME redaction chokepoint — a verbatim quote is where a credential rides in', () => {
    // `provenance[].quote` is verbatim by design, which is exactly why
    // `redactDeep` walks every string at every depth rather than a named list of
    // fields. A finding is MORE likely to quote a credential than an automatic
    // capture, not less.
    const result = proposeFinding(spool, {
      incidentId: INCIDENT_A,
      text: 'the deploy config points at the wrong database',
      confidence: 'medium',
      artifacts: [
        {
          sourceType: 'artifact',
          quote: 'DATABASE_URL=postgres://landfall:hunter2correcthorse@db.internal:5432/incidents',
        },
      ],
    });

    expect(result.outcome).toBe('accepted');
    // Asserted on the FILE, not on the returned object: FR-009's guarantee is
    // that the value never reaches disk on the way out.
    const bytes = readFileSync(spool.fileFor(INCIDENT_A), 'utf8');
    expect(bytes).not.toContain('hunter2correcthorse');
    expect(bytes).toContain('[redacted]');
    // And the responder is TOLD, rather than silently rewritten.
    expect(spool.pending(INCIDENT_A)[0]!.body.redacted).toBe(true);
  });

  describe('duplicate findings (spec.md:221, T076)', () => {
    const input = {
      incidentId: INCIDENT_A,
      text: 'the WAF rule change is not the cause',
      confidence: 'high' as const,
    };

    it('recognizes a retry on the SAME idempotency key', () => {
      const first = proposeFinding(spool, { ...input, idempotencyKey: 'finding-key-0001' });
      expect(first.outcome).toBe('accepted');

      const again = proposeFinding(spool, { ...input, idempotencyKey: 'finding-key-0001' });
      expect(again.outcome).toBe('duplicate');
      expect(spool.pending(INCIDENT_A)).toHaveLength(1);
    });

    it('recognizes the SAME finding proposed again under a FRESH key, by content hash', () => {
      // ⚠️ THE CASE A KEY-ONLY CHECK MISSES, and the one that actually happens:
      // an agent that re-ran its own analysis mints a new key and proposes the
      // identical conclusion. Two copies of one finding on a shared timeline is
      // exactly the duplicated-investigation problem this product exists to
      // reduce.
      expect(proposeFinding(spool, { ...input, idempotencyKey: 'key-a-00000001' }).outcome).toBe(
        'accepted',
      );
      const second = proposeFinding(spool, { ...input, idempotencyKey: 'key-b-00000002' });
      expect(second.outcome).toBe('duplicate');
      expect(spool.pending(INCIDENT_A)).toHaveLength(1);
    });

    it('REPORTS the duplicate rather than silently discarding it', () => {
      const first = proposeFinding(spool, { ...input, idempotencyKey: 'key-c-00000003' });
      const again = proposeFinding(spool, { ...input, idempotencyKey: 'key-c-00000003' });
      // An agent told "accepted" for a write that vanished cannot tell that from
      // a write that landed. The existing entry is handed back so the caller can
      // say which one it already has.
      expect(again).toMatchObject({ outcome: 'duplicate' });
      expect((again as { existing: { id: string } }).existing.id).toBe(
        (first as { entry: { id: string } }).entry.id,
      );
    });

    it('does NOT treat a genuinely different finding as a duplicate', () => {
      proposeFinding(spool, { ...input, idempotencyKey: 'key-d-00000004' });
      const different = proposeFinding(spool, {
        ...input,
        text: 'the origin pool is the cause',
        idempotencyKey: 'key-e-00000005',
      });
      expect(different.outcome).toBe('accepted');
      expect(spool.pending(INCIDENT_A)).toHaveLength(2);
    });
  });
});

describe('US2: attached to two incidents at once (spec.md:220, T076)', () => {
  let dir: string;
  let store: MirrorStore;
  let spool: Spool;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-us2-two-');
    store = new MirrorStore({
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
    });
    spool = new Spool({ dir: join(dir, 'spool') });
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps each incident in its own spool FILE, so one cannot leak into the other room', () => {
    proposeFinding(spool, { incidentId: INCIDENT_A, text: 'A: origin rolled back', confidence: 'high' });
    proposeFinding(spool, { incidentId: INCIDENT_B, text: 'B: queue backlog', confidence: 'low' });

    expect(spool.fileFor(INCIDENT_A)).not.toBe(spool.fileFor(INCIDENT_B));
    expect(spool.pending(INCIDENT_A)).toHaveLength(1);
    expect(spool.pending(INCIDENT_B)).toHaveLength(1);
    expect(readFileSync(spool.fileFor(INCIDENT_A), 'utf8')).not.toContain('queue backlog');
    expect(readFileSync(spool.fileFor(INCIDENT_B), 'utf8')).not.toContain('origin rolled back');
  });

  it('scopes the duplicate check per incident — the same finding in two rooms is two findings', () => {
    const a = proposeFinding(spool, {
      incidentId: INCIDENT_A,
      text: 'the deploy at 14:02 is implicated',
      confidence: 'medium',
    });
    const b = proposeFinding(spool, {
      incidentId: INCIDENT_B,
      text: 'the deploy at 14:02 is implicated',
      confidence: 'medium',
    });
    expect(a.outcome).toBe('accepted');
    expect(b.outcome).toBe('accepted');
  });

  it('scopes capture rows per incident in the mirror, and one incident bound does not refuse the other', async () => {
    const capA = new CapturePipeline({ store, spool, incidentId: () => INCIDENT_A });
    const capB = new CapturePipeline({ store, spool, incidentId: () => INCIDENT_B });

    capA.offer({ host: 'claude-code', event: 'PostToolUse', toolName: 'Bash', command: 'kubectl get pods' });
    capB.offer({ host: 'claude-code', event: 'PostToolUse', toolName: 'Bash', command: 'psql -c "select 1"' });
    await capA.drain();
    await capB.drain();

    expect(spool.pending(INCIDENT_A)).toHaveLength(1);
    expect(spool.pending(INCIDENT_B)).toHaveLength(1);
    // The mirror is one database with an `incident_id` column, which is already
    // the shape `data-model.md` §10 specifies — no per-incident file needed
    // there because the reaper and the cursor both key on it.
    expect(store.captureCount()).toBe(2);
  });
});

describe('US2: the Default-tier hook adapters (T066, against T003 verified shapes)', () => {
  it("normalizes Claude Code's PostToolUse `inputs`/`response` shape", () => {
    const [event] = normalizeHookEvent('claude-code', 'PostToolUse', {
      tool_name: 'Bash',
      tool_input: { command: 'kubectl rollout status deploy/api' },
      tool_response: 'deployment "api" successfully rolled out',
    });
    expect(event).toMatchObject({ host: 'claude-code', toolName: 'Bash', failed: false });
    expect(event!.command).toContain('kubectl');
  });

  it("expands Claude Code's BATCH resolution into one event per tool call", () => {
    // A parallel tool block is most of a modern agent turn. An adapter that
    // handled only the singular event would silently capture nothing for it.
    const events = normalizeHookEvent('claude-code', 'PostToolBatch', {
      tool_calls: [
        { tool_name: 'Read', tool_input: { file_path: 'a.ts' }, tool_response: 'ok' },
        { tool_name: 'Read', tool_input: { file_path: 'b.ts' }, tool_response: 'ok' },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.path)).toEqual(['a.ts', 'b.ts']);
  });

  it("normalizes Codex's nested hook-specific-output struct", () => {
    const [event] = normalizeHookEvent('codex', 'PostToolUse', {
      hook_specific_output: {
        tool_name: 'shell',
        tool_input: { command: 'aws logs filter-log-events' },
        tool_output: '412 events',
      },
    });
    expect(event).toMatchObject({ host: 'codex', toolName: 'shell' });
    expect(event!.output).toContain('412');
  });

  it("normalizes Cursor's afterShellExecution `{command, output, duration, sandbox}`", () => {
    const [event] = normalizeHookEvent('cursor', 'afterShellExecution', {
      command: 'pnpm nx run api:test',
      output: 'Tests: 118 passed',
      duration: 41_000,
      sandbox: 'workspace',
    });
    expect(event).toMatchObject({ host: 'cursor', durationMs: 41_000, failed: false });
    // The shell IS the tool here; naming it keeps every entry classifiable by
    // the same rules rather than introducing a nameless special case.
    expect(event!.toolName).toBe('shell');
  });

  it("reads failure from Cursor's own EVENT NAME, not only from a payload flag", () => {
    // Cursor signals failure by dispatching `postToolUseFailure` rather than by
    // setting a flag, so an adapter subscribed only to the success name captures
    // a one-sided investigation: every check that passed and none that failed.
    const [event] = normalizeHookEvent('cursor', 'postToolUseFailure', {
      tool_name: 'read_file',
      file_path: 'infra/missing.tf',
    });
    expect(event!.failed).toBe(true);
  });

  it('ignores events a host does not treat as post-execution, and hosts with no adapter', () => {
    expect(normalizeHookEvent('claude-code', 'PreToolUse', { tool_name: 'Bash' })).toHaveLength(0);
    expect(normalizeHookEvent('nonesuch', 'PostToolUse', { tool_name: 'Bash' })).toHaveLength(0);
  });

  describe("Codex's feature flag (research.md R6 consequence 2)", () => {
    // ⚠️ REGISTERING A HOOK INTO A FILE THE HOST IGNORES IS A SILENT DEAD END:
    // the attach succeeds, the entry is written, the journal records it, and
    // capture is zero forever. So it is detected and reported, never assumed.
    it('reports ready only when the flag is explicitly true', () => {
      expect(readCodexHooksFlag('codex_hooks = true\n')).toEqual({ ready: true });
      expect(readCodexHooksFlag('model = "gpt-5"\ncodex_hooks=true')).toEqual({ ready: true });
    });

    it('reports WHY it is not ready, distinguishing absent from false from unreadable', () => {
      expect(readCodexHooksFlag('codex_hooks = false')).toMatchObject({ reason: 'flag-false' });
      expect(readCodexHooksFlag('model = "gpt-5"')).toMatchObject({ reason: 'flag-absent' });
      expect(readCodexHooksFlag(undefined)).toMatchObject({ reason: 'config-unreadable' });
    });

    it('does not count a COMMENTED-OUT flag as set — that is what turning it off looks like', () => {
      expect(readCodexHooksFlag('# codex_hooks = true')).toMatchObject({ reason: 'flag-absent' });
    });
  });
});
