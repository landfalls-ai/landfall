// us6-full-tier-records.spec.ts — the Full tier ENFORCES *and RECORDS*, driven
// through the process the editor actually runs (`src/acp-agent/main.ts`;
// FR-008, FR-013, FR-038, T158/T162/T164/T165).
//
// ⚠️ THIS IS THE END-TO-END CLAIM, AND IT IS THE ONE THAT WAS MISSING — the same
// gap `hook-bridge.spec.ts` closed for the Default tier, one tier up. Every
// piece of the Full tier was already tested: `pdp.ts` decides, `proxy.ts` calls
// `onDecision`/`onCapture`, `flush.ts` queues, `capture-tap.ts` normalizes,
// `pipeline.ts` spools. Nothing tested the only place they are WIRED TOGETHER in
// production, and they were not: `startAcpAgent` built its `AcpProxy` with no
// `onDecision` and no `onCapture`, and `AcpProxyOptions` has no setter, so those
// two callbacks could never be supplied later. The result passed every existing
// spec — the tool call really was blocked — while every Full-tier permission
// decision ever made went unrecorded (FR-038) and every classified session event
// was discarded before reaching `CapturePipeline` (FR-008, the tier's entire
// purpose).
//
// ⚠️ SO IT DRIVES THE REAL ENTRY POINT AGAINST A REAL DAEMON ON A REAL SOCKET.
// `startAcpAgent` is called, not re-implemented; the two peers are the ACP SDK's
// own connection classes over `ndJsonStream` framing; the daemon is a real
// `EdgeDaemon` with a real spool. The ONE thing injected is the pair of byte
// pipes, because production's adapter is a pinned VENDOR binary that needs the
// investigator's model credentials — see `AcpAgentPorts`.
//
// ⚠️ AND EACH ASSERTION IS ABOUT THE FAR END, NEVER THE CALL. "The PDP was
// consulted" and "the decision was recorded" are different claims, and the bug
// this file exists for is precisely the state where the first is true and the
// second is false. So the assertions read the DAEMON'S OWN SPOOL and the
// DAEMON'S OWN capture counters.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import type { GuardrailConfig, GuardrailRule } from '@landfall/contracts';
import type { SessionNotification } from '@agentclientprotocol/sdk';

import { startAcpAgent, type AcpAgentHandle } from '../src/acp-agent/main';
import { ndJsonStreamFrom, type BytePipe } from '../src/daemon/acp/connect';
import {
  ACP_VERBS,
  IPC_VERBS,
  LIFECYCLE_VERBS,
  READ_VERBS,
  WRITE_VERBS,
} from '../src/daemon/ipc/protocol';
import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import { DaemonRpcClient } from '../src/panel/rpc-client';
import type { SpoolEntry } from '../src/daemon/spool/entry';
import { FakeAdapter, FakeEditor } from './support/acp-harness';

const INCIDENT = '0199a0f0-0000-7000-8000-0000000000e1';

const REFUSE_INFRA: GuardrailRule = {
  ruleId: 'prod-write-during-incident',
  classification: 'infra-mutate',
  action: 'refuse',
  reason: 'Incident INC-4821 is active; writes to production infrastructure are refused.',
};

function ruleSet(rules: GuardrailRule[]): GuardrailConfig {
  return { enabled: true, version: 1, asOf: new Date().toISOString(), rules };
}

/**
 * Two `BytePipe`s wired back to back over real Node streams.
 *
 * The `BytePipe` twin of `acp-harness.ts`'s `duplexPair`, because `connectProxy`
 * — which is what `startAcpAgent` calls — takes Node streams and does the
 * `ndJsonStream` conversion itself. Same crossover warning applies: `output` is
 * what this side WRITES, `input` is what it READS, and swapping them produces a
 * connection that hangs with no error.
 */
function bytePipePair(): { a: BytePipe; b: BytePipe; destroy(): void } {
  const aToB = new PassThrough();
  const bToA = new PassThrough();
  return {
    a: { output: aToB, input: bToA },
    b: { output: bToA, input: aToB },
    destroy(): void {
      aToB.destroy();
      bToA.destroy();
    },
  };
}

/** One completed tool call on the session stream — what `capture-tap.ts` turns
 * into a `HarnessEvent`, and the only capture source the Full tier has. */
function completedToolCall(command: string): SessionNotification['update'] {
  return {
    sessionUpdate: 'tool_call_update',
    toolCallId: 'tc-1',
    status: 'completed',
    name: 'Bash',
    rawInput: { command },
    rawOutput: { stdout: 'NAME READY STATUS\napi-7d9f 1/1 Running' },
  } as SessionNotification['update'];
}

/**
 * Poll until a condition holds.
 *
 * ⚠️ REQUIRED RATHER THAN LAZY, AND THE REASON IS THE CONTRACT UNDER TEST.
 * `onDecision` and `onCapture` are called synchronously on the investigator's
 * own turn path and MUST return immediately (FR-013, A6) — so the push to the
 * daemon is deliberately not awaited by anything the agent is waiting on. A test
 * that could assert without waiting would be testing a blocking write, which is
 * the design this one exists to prevent.
 */
async function waitFor(predicate: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('the Full tier records what it decides and captures (FR-008/FR-038)', () => {
  let dir: string;
  let daemon: EdgeDaemon;
  let agent: AcpAgentHandle;
  let editor: FakeEditor;
  let adapter: FakeAdapter;
  let daemonStopped = false;
  const pipes: Array<{ destroy(): void }> = [];

  /** Idempotent, because one test stops the daemon mid-scenario on purpose. */
  const stopDaemon = async (): Promise<void> => {
    if (daemonStopped) return;
    daemonStopped = true;
    await daemon.stop();
  };

  /**
   * Stand up daemon → `startAcpAgent` → fake editor, with a fake adapter on the
   * far side. Everything between the two fakes is the real shipped code path.
   */
  async function start(adapterOptions: ConstructorParameters<typeof FakeAdapter>[0]): Promise<void> {
    const adapterPipe = bytePipePair();
    const editorPipe = bytePipePair();
    pipes.push(adapterPipe, editorPipe);

    // The adapter is connected FIRST, matching `connect.ts`'s own ordering and
    // for its stated reason: the editor-facing handlers forward INTO the
    // adapter, so a fast editor could otherwise `initialize` into nothing.
    adapter = new FakeAdapter(adapterOptions);
    adapter.connect(ndJsonStreamFrom(adapterPipe.b));

    agent = await startAcpAgent(
      { harnessId: 'claude-code', socketPath: daemon.socketPath, edgeBinary: '/usr/local/bin/landfall-edge' },
      () => {
        /* stderr stays quiet in the suite; the daemon-absent path has its own test */
      },
      {
        editor: editorPipe.a,
        openAdapter: () => ({ pipe: adapterPipe.a, stop: () => adapterPipe.destroy() }),
      },
    );

    editor = new FakeEditor();
    editor.connect(ndJsonStreamFrom(editorPipe.b));
  }

  /** One full turn, exactly as an editor drives it. */
  async function runTurn(text: string): Promise<void> {
    await editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });
    await editor.agent.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text }] });
  }

  const decisions = (): SpoolEntry[] =>
    daemon.spool.pending(INCIDENT).filter((entry) => entry.kind === 'action-decision');
  const captures = (): SpoolEntry[] =>
    daemon.spool.pending(INCIDENT).filter((entry) => entry.kind === 'capture');

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-full-tier-'));
    daemonStopped = false;
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'f.sock'),
      lockPath: join(dir, 'run', 'f.pid'),
      dbPath: join(dir, 'mirror', 'f.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
    });
    await daemon.start();
    // A room, so a decision and a capture have an incident to be recorded
    // against. The control plane is deliberately unreachable: publication is not
    // what this test is about, and FR-010 already says a record produced offline
    // is queued rather than lost.
    await daemon.joinRoom({
      apiBase: 'http://127.0.0.1:1',
      slug: 'stub-org',
      incidentId: INCIDENT,
      accessToken: 't',
      agentInstanceId: 'agent-1',
    });
    // The tenant's rule set, served to the ACP process over the `guardrails`
    // read verb — the real distribution path, not a hand-built PDP.
    daemon.guardrails.apply(ruleSet([REFUSE_INFRA]));
  });

  afterEach(async () => {
    agent?.stop();
    for (const pipe of pipes) pipe.destroy();
    pipes.length = 0;
    await stopDaemon();
    rmSync(dir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  // FR-038 — every permission decision reaches the audit / room-visible path
  // -------------------------------------------------------------------------

  it('a REFUSED tool call is both blocked and written to the decision queue', async () => {
    await start({ askPermissionFor: { name: 'Bash', command: 'terraform apply -auto-approve' } });
    await runTurn('apply the terraform');

    // BLOCKED: the request was answered by the PDP and never reached the editor.
    // If the proxy had forwarded instead, this fake editor answers ALLOW by
    // default — so the refusal below cannot be the editor's doing.
    expect(editor.observed.permissionRequests).toHaveLength(0);
    expect(agent.proxy.observedPermissionRequests).toBe(1);

    // RECORDED: on the daemon's own durable queue, through the SAME
    // `flushDecision` the Default tier's hook gate uses.
    await waitFor(() => decisions().length === 1, 'the refusal to reach the decision queue');
    const [entry] = decisions();
    expect(entry!.kind).toBe('action-decision');

    const body = entry!.body as {
      targetId: string;
      enforcement: string;
      decision: { outcome: string; classification: string; ruleId?: string; reason?: string };
    };
    expect(body.decision.outcome).toBe('denied');
    expect(body.decision.classification).toBe('infra-mutate');
    expect(body.decision.ruleId).toBe(REFUSE_INFRA.ruleId);
    // The RULE'S OWN reason, carried across the process boundary verbatim —
    // never anything derived from the tool call.
    expect(body.decision.reason).toBe(REFUSE_INFRA.reason);
    // T174 (2): the enforcement the session actually had, not the tier's name.
    expect(body.enforcement).toBe('blocking');
    expect(body.targetId).toBe('Bash:infra-mutate');

    // ⚠️ AND THE COMMAND DID NOT TRAVEL WITH IT. `guardrails/classify.ts`'s
    // bound is that no field on a decision record is wide enough to hold a
    // command line; this asserts the boundary crossing did not quietly widen it.
    expect(JSON.stringify(entry)).not.toContain('terraform apply');
    expect(JSON.stringify(entry)).not.toContain('-auto-approve');
  });

  it('an ALLOWED tool call is recorded too — that is what makes it EVERY decision', async () => {
    // ⚠️ THE HALF THAT IS EASY TO SKIP AND IMPOSSIBLE TO NOTICE MISSING. An
    // audit log of refusals only is one from which nobody can tell whether the
    // guardrail ran at all (`data-model.md` §11).
    await start({ askPermissionFor: { name: 'Bash', command: 'rm -rf ./build' } });
    await runTurn('clean the build');

    await waitFor(() => decisions().length === 1, 'the allow to reach the decision queue');
    const body = decisions()[0]!.body as { decision: { outcome: string; classification: string } };
    expect(body.decision.outcome).toBe('allowed');
    // Classified as a write, matched no rule, allowed — and still recorded.
    expect(body.decision.classification).toBe('filesystem-write');
  });

  it('a READ is not a guardrail question, and writes nothing to the audit log', async () => {
    // `not-applicable` is structurally distinct from `allow`: an audit log that
    // recorded every `grep` would bury the decisions that mean something.
    await start({ askPermissionFor: { name: 'Read' } });
    await runTurn('read the config');

    expect(agent.proxy.observedPermissionRequests).toBe(1);
    // Nothing to wait for, so give the push a real window to arrive in and then
    // assert the absence — otherwise this would pass by racing.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(decisions()).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // FR-008 — the Full tier's capture reaches the pipeline, not the floor
  // -------------------------------------------------------------------------

  it('a completed tool call on the session stream reaches CapturePipeline and the spool', async () => {
    await start({ updates: [completedToolCall('kubectl get pods -n prod')] });
    await runTurn('what is running in prod');

    // The tap normalized it, the push carried it, and the daemon accepted it.
    await waitFor(() => daemon.status().capture.offered === 1, 'the capture to reach the pipeline');

    // …and the pipeline PROCESSED it: classified, redacted, summarized, gated
    // and spooled. `offered` alone would pass for an event dropped at every
    // subsequent stage, which is the failure this assertion exists to catch.
    await daemon.capture.drain();
    expect(daemon.status().capture.spooled).toBe(1);

    await waitFor(() => captures().length === 1, 'the capture to reach the spool');
    // The real tool call's own content came through, rather than an empty stub.
    expect(JSON.stringify(captures()[0])).toContain('kubectl');
  });

  it('forwards the agent output to the editor FIRST and captures second (§4, FR-035)', async () => {
    // Capture is a SIDE EFFECT and must never sit in the forwarding path. The
    // editor sees the notification whether or not anything is recorded.
    await start({ updates: [completedToolCall('kubectl logs deploy/api')] });
    await runTurn('check the api logs');

    expect(editor.observed.updates).toHaveLength(1);
    await waitFor(() => daemon.status().capture.offered === 1, 'the capture to reach the pipeline');
  });

  // -------------------------------------------------------------------------
  // FR-040 / SC-012 — none of this may depend on the daemon being there
  // -------------------------------------------------------------------------

  it('keeps proxying when the daemon is gone: the turn completes, the record is dropped', async () => {
    await start({
      askPermissionFor: { name: 'Bash', command: 'terraform destroy' },
      updates: [completedToolCall('kubectl get pods')],
    });
    // The SC-012 case, arrived at from the recording side: Edge quits mid-session.
    await stopDaemon();

    // The investigator's turn still completes, and the guardrail still refuses
    // from the rule set already cached in this process.
    await expect(runTurn('tear it down')).resolves.toBeUndefined();
    expect(editor.observed.permissionRequests).toHaveLength(0);
    expect(editor.observed.updates).toHaveLength(1);
  });

  // -------------------------------------------------------------------------
  // The socket boundary — what arrives over it is INPUT, not a typed object
  // -------------------------------------------------------------------------

  describe('the daemon re-validates what the ACP process sends it', () => {
    // ⚠️ THE SOCKET'S ACCESS CONTROL IS `0700` ON A DIRECTORY AND NOTHING ELSE
    // (`ipc/server.ts`: Node exposes no `SO_PEERCRED`). That admits this user's
    // processes and excludes every other user's — it is NOT a reason to believe
    // the bytes, because one of these payloads lands in a HASH-CHAINED AUDIT LOG
    // nobody can redact afterwards.
    const call = async <T>(method: string, params: Record<string, unknown>): Promise<T> =>
      new DaemonRpcClient({ socketPath: daemon.socketPath }).call<T>(method, params);

    const validDecision = {
      outcome: 'refuse',
      classification: 'infra-mutate',
      ruleId: REFUSE_INFRA.ruleId,
      reason: REFUSE_INFRA.reason,
      enforcement: 'blocking',
    };

    it('records a well-formed decision, and refuses each malformed one BY NAME', async () => {
      await expect(call('guardrailDecision', { decision: validDecision, call: { name: 'Bash' } })).resolves.toEqual({
        outcome: 'queued',
      });

      // An outcome outside the closed enum.
      await expect(
        call<{ outcome: string }>('guardrailDecision', {
          decision: { ...validDecision, outcome: 'auto-approve' },
        }),
      ).resolves.toMatchObject({ outcome: 'refused' });

      // ⚠️ NO ENFORCEMENT MODE IS NOT DEFAULTED TO `blocking`. T174's whole point
      // is that enforcement is MEASURED per session; a record claiming an action
      // was blocked by a session that could not block is the lie it exists to
      // prevent.
      await expect(
        call<{ outcome: string }>('guardrailDecision', {
          decision: { outcome: 'refuse', classification: 'infra-mutate' },
        }),
      ).resolves.toMatchObject({ outcome: 'refused' });

      // A rule id that is not a bare identifier — refused whole, never recorded
      // with the id quietly stripped (an entry saying "denied, by no rule in
      // particular" is indistinguishable from the legitimate no-rule `allow`).
      await expect(
        call<{ outcome: string }>('guardrailDecision', {
          decision: { ...validDecision, ruleId: 'rule id with spaces\nand a newline' },
        }),
      ).resolves.toMatchObject({ outcome: 'refused' });

      // Exactly one entry — the well-formed one — reached the queue.
      await waitFor(() => decisions().length === 1, 'only the valid decision to be queued');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(decisions()).toHaveLength(1);
    });

    it('never records a `held-for-human` decision against the agent (T166)', async () => {
      // A rule requiring a human is NOT a decision. Its answer is recorded
      // against THAT HUMAN by the approval path; a record written here would
      // attribute it to the agent's session, which is the merge FR-050 forbids.
      await expect(
        call('guardrailDecision', {
          decision: { ...validDecision, outcome: 'held-for-human' },
        }),
      ).resolves.toMatchObject({ outcome: 'not-recorded' });
      expect(decisions()).toHaveLength(0);
    });

    it('accepts only the closed set of capture fields, and drops the rest', async () => {
      const accepted = await call<{ accepted: number }>('captureEvent', {
        event: {
          host: 'claude-code',
          event: 'acp:claude-code',
          toolName: 'Bash',
          command: 'kubectl describe pod api-7d9f',
          // Not a `HarnessEvent` field. It must not survive the crossing —
          // `classify.ts`'s claim is that the set of strings which can leave the
          // machine is enumerable from source, and a spread of whatever arrived
          // would let a caller add to it.
          smuggled: 'AKIAIOSFODNN7EXAMPLE',
          occurredAt: 'not a date at all',
        },
      });
      expect(accepted).toEqual({ accepted: 1 });

      await daemon.capture.drain();
      const [entry] = captures();
      expect(entry).toBeDefined();
      expect(JSON.stringify(entry)).toContain('kubectl');
      expect(JSON.stringify(entry)).not.toContain('smuggled');
      expect(JSON.stringify(entry)).not.toContain('AKIAIOSFODNN7EXAMPLE');
      // An unparseable `occurredAt` was dropped rather than passed through, so
      // the entry carries the daemon's own clock instead of failing its schema
      // at the far end and being counted as an error.
      expect(daemon.status().capture.errors).toBe(0);
      expect(Date.parse((entry!.body as { observedAt: string }).observedAt)).not.toBeNaN();
    });

    it('answers 0 for an event it cannot read, rather than throwing at the caller', async () => {
      // FR-013 at the process boundary: the far end of this socket is inside the
      // investigator's own agent turn.
      await expect(call('captureEvent', { event: { host: 'not-a-harness', event: 'x' } })).resolves.toEqual({
        accepted: 0,
      });
      await expect(call('captureEvent', { event: 'not even an object' })).resolves.toEqual({ accepted: 0 });
      // A tool call with no name, no command and no path is a gap, not an entry
      // saying an unknown thing happened.
      await expect(call('captureEvent', { event: { host: 'claude-code', event: 'acp:x' } })).resolves.toEqual({
        accepted: 0,
      });
      expect(daemon.status().capture.offered).toBe(0);
    });

    it('is not reachable from the panel at all', () => {
      // The renderer is sandboxed with no Node integration and reaches the
      // daemon only through the preload bridge, which `panel/main.ts` builds
      // from these three groups. A verb that carries an audit record must not be
      // callable by the surface that renders untrusted incident content.
      const panelSurface = new Set<string>([...READ_VERBS, ...WRITE_VERBS, ...LIFECYCLE_VERBS]);
      for (const verb of ACP_VERBS) expect(panelSurface.has(verb)).toBe(false);
      // …and they ARE on the daemon's own table, so this is a containment
      // assertion rather than an assertion that they do not exist.
      for (const verb of ACP_VERBS) expect(IPC_VERBS as readonly string[]).toContain(verb);
    });
  });
});
