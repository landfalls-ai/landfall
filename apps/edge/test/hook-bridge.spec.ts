// hook-bridge.spec.ts — the path a REAL Claude Code tool call takes into
// Landfall (`src/daemon/capture/hook-bridge.ts`; FR-008/FR-013).
//
// ⚠️ THIS IS THE END-TO-END CLAIM, AND IT IS THE ONE THAT WAS MISSING. Every
// stage of capture was already unit tested — classify, redact, summarize, spool
// — against events constructed by the test. Nothing proved that an event
// produced by a real harness hook could REACH stage one: `onHookEvent` had no
// caller outside its own definition and no IPC verb led to it. So this test
// drives the bridge against a REAL `EdgeDaemon` on a REAL Unix socket with a
// REAL Claude-Code-shaped `PostToolUse` payload, and asserts the entry comes out
// the far end on the outbound spool.
//
// ⚠️ THE BRIDGE'S FUNCTION IS IMPORTED, NOT SPAWNED. Spawning the built bundle
// would add a build step and a process boundary to a test whose interesting
// assertions are all on the daemon's side of it; the JSON-RPC round trip over
// the socket — the part that could actually be wrong — is exercised either way,
// because `runHookBridge` opens the real socket itself.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';
import {
  DEFAULT_HOOK_EVENT,
  parseHookBridgeArgv,
  readAllStdin,
  runHookBridge,
} from '../src/daemon/capture/hook-bridge';
import { Readable } from 'node:stream';

const INCIDENT = '0199a0f0-0000-7000-8000-0000000000f1';

/** The shape Claude Code actually pipes into a `PostToolUse` hook command:
 * session metadata, the event's own name, and the tool call's input/response
 * under their snake_case keys (`capture/hooks/claude-code.ts`, verified in T003
 * against the shipped 2.1.246 bundle). */
function postToolUsePayload(command: string): Record<string, unknown> {
  return {
    session_id: 'f4a6b2f0-0000-4000-8000-000000000001',
    transcript_path: '/Users/someone/.claude/projects/x/transcript.jsonl',
    cwd: '/Users/someone/code/api',
    hook_event_name: 'PostToolUse',
    tool_name: 'Bash',
    tool_input: { command, description: 'check the origin pool' },
    tool_response: {
      stdout: 'origin_5xx 31%\nlatency_p99 4200ms',
      stderr: '',
      interrupted: false,
    },
  };
}

describe('the capture hook bridge (FR-008)', () => {
  let dir: string;
  let daemon: EdgeDaemon;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-hook-bridge-'));
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'b.sock'),
      lockPath: join(dir, 'run', 'b.pid'),
      dbPath: join(dir, 'mirror', 'b.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
    });
    await daemon.start();
    // A room, so capture has an incident to spool against. The control plane is
    // deliberately unreachable — publication is not what this test is about, and
    // FR-010 already says an entry produced offline is queued, not lost.
    await daemon.joinRoom({
      apiBase: 'http://127.0.0.1:1',
      slug: 'stub-org',
      incidentId: INCIDENT,
      accessToken: 't',
      agentInstanceId: 'agent-1',
    });
  });

  afterEach(async () => {
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const bridge = (stdin: string, extraArgs: string[] = []) =>
    runHookBridge({
      argv: ['--host=claude-code', `--socket=${daemon.socketPath}`, ...extraArgs],
      stdin,
    });

  it('carries a real PostToolUse payload from stdin into the capture pipeline', async () => {
    const payload = postToolUsePayload('kubectl logs deploy/api --since=5m');
    const outcome = await bridge(JSON.stringify(payload));

    // The daemon accepted exactly one normalized event, on the CAPTURE path —
    // asserted rather than assumed, because the same bridge now also carries the
    // pre-execution guardrail gate, and a post-execution delivery that took the
    // gate branch would be deciding about a tool call that has already run.
    expect(outcome).toEqual({ accepted: 1, mode: 'capture' });
    expect(daemon.status().capture.offered).toBe(1);

    // …and the pipeline PROCESSED it: classified, redacted, summarized and
    // spooled. `offered` alone would pass for an event dropped at every
    // subsequent stage, which is the failure this test exists to catch.
    await daemon.capture.drain();
    expect(daemon.status().capture.spooled).toBe(1);

    const pending = daemon.spool.pending(INCIDENT);
    expect(pending).toHaveLength(1);
    // The tool call's own content made it through, rather than an empty stub.
    expect(JSON.stringify(pending[0])).toContain('kubectl');
  });

  it('reads the event name out of the payload rather than assuming one', async () => {
    // A single installed entry keeps working if the host routes a second
    // post-execution event through the same command.
    const outcome = await bridge(
      JSON.stringify({ ...postToolUsePayload('ls'), hook_event_name: 'PostToolBatch' }),
    );
    // `PostToolBatch` with no `tool_calls` array normalizes to the single-call
    // form — the event name is read, not assumed, so one entry covers both.
    expect(outcome.mode).toBe('capture');
    expect(outcome.accepted).toBe(1);
  });

  it('takes the GATE path for a pre-execution payload, even at a capture-marked entry', async () => {
    // ⚠️ THE UNION RULE (T174). Either the installer's baked `--mode=gate` or a
    // payload whose event name this host treats as pre-execution makes it a
    // gate. Both signals have to be lost before a guardrail silently degrades
    // into a capture hook that allows everything — and a `PreToolUse` payload
    // captured as if it were post-execution would put a tool call on the
    // timeline that has not run yet.
    const outcome = await bridge(
      JSON.stringify({ ...postToolUsePayload('ls'), hook_event_name: 'PreToolUse' }),
    );
    expect(outcome.mode).toBe('gate');
    // Nothing captured: this event describes a call that has not happened.
    expect(outcome.accepted).toBe(0);
    expect(daemon.status().capture.offered).toBe(0);
    // And with no org rules configured, the gate ALLOWS — `Organization
    // .guardrailConfig` is default-OFF, so most orgs refuse nothing and this is
    // the common case, not a degraded one.
    //
    // `enforcement` here is the HARNESS'S CAPABILITY, read without touching the
    // filesystem: on this path Landfall IS the pre-execution hook, so the
    // registration is proven by the call itself and re-deriving it from a
    // settings file would only add a way for an `EACCES` to soften a real
    // refusal. The panel's `status.guardrail.enforcement` answers the other
    // question — "is anything registered right now?" — and does read the file.
    expect(outcome.verdict).toEqual({
      action: 'allow',
      exitCode: 0,
      enforcement: 'blocking',
      outcome: 'allow',
    });
  });

  it('drains ALL of stdin, not the first chunk', async () => {
    // A payload carrying a large tool response arrives in several chunks, and
    // parsing only the first is how a bridge silently captures nothing for
    // exactly the tool calls worth capturing.
    const payload = postToolUsePayload('cat /var/log/api.log');
    const raw = JSON.stringify(payload);
    const chunked = Readable.from([raw.slice(0, 40), raw.slice(40, 120), raw.slice(120)]);
    expect(await readAllStdin(chunked)).toBe(raw);
  });

  // -------------------------------------------------------------------------
  // FR-013 at the process boundary — capture is dropped, never the tool call
  // -------------------------------------------------------------------------

  it('fails silently when the daemon is not running, rather than failing the tool call', async () => {
    // The SC-012 case: an investigator quit Edge and kept working. To their
    // harness this must be indistinguishable from Edge never having been there.
    const outcome = await runHookBridge({
      argv: ['--host=claude-code', `--socket=${join(dir, 'run', 'nobody-is-here.sock')}`],
      stdin: JSON.stringify(postToolUsePayload('ls')),
    });
    expect(outcome.accepted).toBe(0);
    expect(outcome.skipped).toContain('daemon-absent');
  });

  it('does not throw on a payload that is not JSON', async () => {
    // Another program writes this stdin. A throw here is a non-zero exit inside
    // the harness somebody is using to fix an outage.
    await expect(bridge('this is not json {{{')).resolves.toEqual({
      accepted: 0,
      mode: 'capture',
      skipped: 'the hook payload was not JSON',
    });
  });

  it('does not throw on an empty stdin', async () => {
    await expect(bridge('')).resolves.toEqual({
      accepted: 0,
      mode: 'capture',
      skipped: 'the hook payload was not JSON',
    });
  });

  it('never resolves to anything but a counted outcome, whatever argv it is given', async () => {
    const args = parseHookBridgeArgv(['--nonsense', '--host', 'claude-code', '--host=cursor']);
    // A flag typo yields defaults rather than an error; the last `--key=value`
    // wins, and a bare `--host` with a separate value is ignored rather than
    // half-parsed.
    expect(args.host).toBe('cursor');
    expect(args.socketPath).toBeUndefined();
    expect(args.timeoutMs).toBeGreaterThan(0);
    expect(DEFAULT_HOOK_EVENT).toBe('PostToolUse');
  });
});
