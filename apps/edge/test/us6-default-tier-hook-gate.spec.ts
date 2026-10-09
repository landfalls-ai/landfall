// us6-default-tier-hook-gate.spec.ts — the Default tier's guardrail, END TO
// END, through the hook Landfall actually installs (Landfall Edge T174;
// spec.md FR-037, Clarifications 2026-08-31 follow-up).
//
// ⚠️ WHAT THIS FILE EXISTS TO CATCH, STATED PLAINLY. `us6-default-tier-guardrail
// .spec.ts` already asserted that `evaluateHookGate` returns `deny`/exit 2 for a
// refused action, and every one of its assertions passed while the feature did
// NOTHING: no `PreToolUse` hook was ever registered in any harness config,
// `onHookGate` had zero call sites in the daemon, and the panel and the attach
// picker both told the investigator that guardrails at this tier "really do
// block". A unit test of the verdict function cannot see that gap — by
// construction, it calls the function the product does not.
//
// So this file refuses to call `evaluateHookGate`, `onHookGate` or any verdict
// function directly. It starts from the two ends a real machine has:
//
//   1. THE FILE CLAUDE CODE READS. `installClaudeCodeHooks` writes a real
//      `.claude/settings.json`; the command string is read back OUT of that file
//      rather than reconstructed, so the test is driven by whatever was actually
//      registered.
//   2. THE PROCESS CLAUDE CODE SPAWNS. That command is executed through a REAL
//      `/bin/sh -c`, with the interpreter path deliberately containing a space
//      and an apostrophe, to prove the argv survives the shell — `shellQuote`
//      exists because unquoted `/Applications/Landfall Edge.app/…` is four
//      arguments and the hook silently never runs.
//
// In between sits the bridge's own `main()` — the real entry point, with a real
// Claude-Code-shaped `PreToolUse` payload on stdin and a REAL `EdgeDaemon` on a
// REAL Unix socket holding a REAL org guardrail rule — and the assertions are
// the three things Claude Code actually reads: the exit code, stdout, and
// stderr.
//
// ⚠️ THE DENY CONTRACT ASSERTED HERE WAS READ OUT OF THE SHIPPED 2.1.246 BINARY.
// Exit 2 → *"show stderr to model and block tool call"*, and its result handler
// (`if (status === 2) { yield { blockingError: … , outcome: "blocking" }; return;
// }`) returns before stdout is parsed, which is why the refusal reason is on
// stderr ALONE on a deny. The JSON path is
// `hookSpecificOutput.permissionDecision: "deny"` with
// `permissionDecisionReason`. Both are emitted; both are asserted.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import type { GuardrailRule } from '@landfall/contracts';

import { main } from '../src/daemon/capture/hook-bridge';
import { EdgeDaemon } from '../src/daemon/main';
import { ChangeJournal } from '../src/daemon/harness/change-journal';
import {
  CLAUDE_CODE_GATE_EVENT,
  CLAUDE_CODE_HOOK_EVENT,
  claudeCodeSettingsPath,
} from '../src/daemon/harness/install-hooks';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';

const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c4';

/** The org's rule. A real one: refuse deploy-classified actions for the duration
 * of an incident, with the organization's own sentence attached. */
const REFUSE_DEPLOY: GuardrailRule = {
  ruleId: 'no-deploys-during-incident',
  classification: 'deploy',
  action: 'refuse',
  reason: 'Incident INC-4821 is active; deploys are refused until it is resolved.',
};

/** A second rule on a different classification, so "the gate refuses
 * everything" cannot pass this file. */
const HOLD_INFRA: GuardrailRule = {
  ruleId: 'infra-needs-a-human',
  classification: 'infra-mutate',
  action: 'require-human',
  reason: 'Production infrastructure changes need a named approver during an incident.',
};

/**
 * The payload Claude Code actually pipes into a `PreToolUse` hook command.
 *
 * Schema read from the shipped 2.1.246 bundle rather than from documentation:
 * `{ session_id, cwd, hook_event_name: "PreToolUse", tool_name, tool_input,
 * tool_use_id }` — note there is no `tool_response`, which is what makes it a
 * PRE-execution event and the reason the capture adapter yields nothing for it.
 */
function preToolUsePayload(input: Record<string, unknown>, toolName = 'Bash'): Record<string, unknown> {
  return {
    session_id: 'f4a6b2f0-0000-4000-8000-0000000000c4',
    transcript_path: '/Users/someone/.claude/projects/x/transcript.jsonl',
    cwd: '/Users/someone/code/api',
    hook_event_name: CLAUDE_CODE_GATE_EVENT,
    tool_name: toolName,
    tool_input: input,
    tool_use_id: 'toolu_01ABCDEF',
  };
}

function postToolUsePayload(command: string): Record<string, unknown> {
  return {
    session_id: 'f4a6b2f0-0000-4000-8000-0000000000c4',
    cwd: '/Users/someone/code/api',
    hook_event_name: CLAUDE_CODE_HOOK_EVENT,
    tool_name: 'Bash',
    tool_input: { command },
    tool_response: { stdout: 'ok', stderr: '', interrupted: false },
  };
}

/** What the hook process wrote and exited with — the three things the harness
 * reads, and nothing else. */
interface HookRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

describe('FR-037 end to end — the Default tier refuses through a real installed hook', () => {
  let dir: string;
  let workspaceDir: string;
  let daemon: EdgeDaemon;
  let journal: ChangeJournal;
  /** The interpreter path an attach bakes into the command. Deliberately
   * hostile: a space AND an apostrophe, exactly like
   * `/Applications/Landfall Edge.app/Contents/MacOS/Landfall Edge` on a user
   * called `o'brien`. */
  let interpreter: string;
  let bridgeScript: string;
  /** Set by the one test that stops the daemon itself, so `afterEach` does not
   * close an already-closed store. */
  let stopped: boolean;

  const settingsPath = (): string => claudeCodeSettingsPath(workspaceDir);

  const settings = (): { hooks?: Record<string, unknown[]> } =>
    JSON.parse(readFileSync(settingsPath(), 'utf8')) as { hooks?: Record<string, unknown[]> };

  /** The literal command string Claude Code will run for one event, READ BACK
   * OUT OF THE FILE. Never reconstructed: a test that rebuilt it would pass
   * against a settings file the installer never wrote.
   *
   * Matched on the daemon's own socket rather than on the bridge path, because
   * the bridge path is SHELL-QUOTED in the file — `Landfall Edge's App` is
   * written `Landfall Edge'\''s App` — which is the very escaping the shell test
   * below exists to prove. */
  const installedCommand = (event: string): string => {
    const groups = settings().hooks?.[event] ?? [];
    for (const group of groups) {
      const hooks = (group as { hooks?: Array<{ command?: string }> }).hooks ?? [];
      for (const hook of hooks) {
        if (typeof hook.command === 'string' && hook.command.includes(`--socket=${daemon.socketPath}`)) {
          return hook.command;
        }
      }
    }
    throw new Error(`no Landfall hook registered under ${event}`);
  };

  /**
   * Run the installed command through a REAL `/bin/sh -c` and recover the argv
   * the bridge process would have received.
   *
   * ⚠️ THIS IS THE HALF A FUNCTION-LEVEL TEST CANNOT COVER. The registered value
   * is a SHELL STRING, and the failure it can have is one no assertion about
   * `runHookBridge` would ever see: a path with a space splits into extra
   * arguments, `--socket` arrives truncated, and the hook runs, exits 0, and
   * gates nothing. The `interpreter` here is a real executable script that
   * records `"$@"`, so what comes back is what the shell really produced.
   */
  const argvThroughRealShell = (command: string): string[] => {
    const argvOut = join(dir, 'argv.txt');
    rmSync(argvOut, { force: true });
    execFileSync('/bin/sh', ['-c', command], { stdio: ['pipe', 'pipe', 'pipe'], input: '' });
    return readFileSync(argvOut, 'utf8').split('\n').filter((line) => line !== '');
  };

  /** Drive the bridge's REAL entry point with a real payload, and report the
   * three things Claude Code reads. */
  const runHook = async (argv: readonly string[], payload: unknown): Promise<HookRun> => {
    let stdout = '';
    let stderr = '';
    const exitCode = await main({
      argv,
      stdin: Readable.from([JSON.stringify(payload)]),
      stdout: (chunk) => {
        stdout += chunk;
      },
      stderr: (chunk) => {
        stderr += chunk;
      },
    });
    return { exitCode, stdout, stderr };
  };

  /** stdout parsed as the hook control document Claude Code expects. */
  const control = (run: HookRun): Record<string, unknown> =>
    JSON.parse(run.stdout) as Record<string, unknown>;

  beforeEach(async () => {
    stopped = false;
    dir = mkdtempSync(join(tmpdir(), 'edge-gate-e2e-'));
    workspaceDir = join(dir, 'workspace');
    mkdirSync(workspaceDir, { recursive: true });

    // A path with a space and an apostrophe in it, holding a real executable
    // that records its argv. This stands in for the packaged app binary.
    const appDir = join(dir, "Landfall Edge's App", 'Contents', 'MacOS');
    mkdirSync(appDir, { recursive: true });
    interpreter = join(appDir, 'Landfall Edge');
    writeFileSync(
      interpreter,
      ['#!/bin/sh', `printf '%s\\n' "$@" > ${JSON.stringify(join(dir, 'argv.txt'))}`, 'exit 0', ''].join('\n'),
    );
    chmodSync(interpreter, 0o755);
    // The bridge script path also carries a space, for the same reason.
    bridgeScript = join(dir, "Landfall Edge's App", 'Contents', 'Resources', 'hook-bridge.js');
    mkdirSync(join(dir, "Landfall Edge's App", 'Contents', 'Resources'), { recursive: true });
    writeFileSync(bridgeScript, '// stand-in for the bundled bridge\n');

    journal = new ChangeJournal({ path: join(dir, 'edge-changes.jsonl'), edgeVersion: '9.9.9-test' });

    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'g.sock'),
      lockPath: join(dir, 'run', 'g.pid'),
      dbPath: join(dir, 'mirror', 'g.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      workspaceDir,
      journalPath: join(dir, 'edge-changes.jsonl'),
      hookBridgeScript: bridgeScript,
      hookInterpreter: interpreter,
    });
    await daemon.start();
    // A room, so a decision has an incident to be recorded against. The control
    // plane is deliberately unreachable — FR-010 says a decision taken offline is
    // queued, not lost, and publication is not what this file is about.
    await daemon.joinRoom({
      apiBase: 'http://127.0.0.1:1',
      slug: 'stub-org',
      incidentId: INCIDENT,
      accessToken: 't',
      agentInstanceId: 'agent-1',
    });

    // The ORGANIZATION's guardrail configuration, as it arrives from the control
    // plane and is cached locally.
    daemon.guardrails.apply({
      enabled: true,
      version: 7,
      asOf: new Date().toISOString(),
      rules: [REFUSE_DEPLOY, HOLD_INFRA],
    });
  });

  afterEach(async () => {
    if (!stopped) await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Attach for real: this is the investigator choosing the Default tier. */
  const attach = (): void => {
    const result = daemon.attachHarness('claude-code');
    expect(result.outcome).toBe('attached');
  };

  // -------------------------------------------------------------------------
  // (1) The registration exists at all — the gap this whole change closes
  // -------------------------------------------------------------------------

  it('registers a PreToolUse hook, not only a PostToolUse one', () => {
    attach();
    const hooks = settings().hooks ?? {};
    expect(Object.keys(hooks).sort()).toEqual([CLAUDE_CODE_HOOK_EVENT, CLAUDE_CODE_GATE_EVENT].sort());
    // ⚠️ The pre-execution entry is the one that did not exist. Without it there
    // is nothing to consult before a tool runs, whatever the PDP would have
    // decided.
    expect(installedCommand(CLAUDE_CODE_GATE_EVENT)).toContain('--mode=gate');
  });

  it('survives a real /bin/sh with a space and an apostrophe in every path', () => {
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_GATE_EVENT));
    // Exactly four arguments — not seven, which is what an unquoted
    // `Landfall Edge's App` would produce.
    expect(argv).toEqual([
      bridgeScript,
      '--host=claude-code',
      `--socket=${daemon.socketPath}`,
      '--mode=gate',
    ]);
  });

  // -------------------------------------------------------------------------
  // (2) The refusal, end to end
  // -------------------------------------------------------------------------

  it('DENIES a refused action: exit 2, the deny verdict on stdout, the reason on stderr', async () => {
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_GATE_EVENT)).slice(1);

    const run = await runHook(
      argv,
      preToolUsePayload({ command: 'helm upgrade api ./chart --install', description: 'ship the fix' }),
    );

    // ⚠️ THE ONE ASSERTION THAT WOULD HAVE FAILED BEFORE THIS CHANGE, AND THE
    // ONLY ONE THE HARNESS ACTS ON: a non-zero exit is what Claude Code reads as
    // a block. Asserted as the number rather than as a label, so a refactor that
    // made it `1` fails here instead of in somebody's incident.
    expect(run.exitCode).toBe(2);

    // On exit 2, STDERR is the sentence the model is shown — and it carries the
    // ORGANIZATION'S OWN reason, verbatim, with no Landfall diagnostics mixed in.
    expect(run.stderr.trim()).toBe(REFUSE_DEPLOY.reason);
    expect(run.stderr).not.toContain('[landfall-edge]');

    // And the non-deprecated JSON path says the same thing, so the refusal does
    // not depend on a single mechanism.
    expect(control(run)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: REFUSE_DEPLOY.reason,
      },
      reason: REFUSE_DEPLOY.reason,
    });
  });

  it('records the refusal on the same audit path a Full-tier refusal takes (FR-038)', async () => {
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_GATE_EVENT)).slice(1);
    await runHook(argv, preToolUsePayload({ command: 'argocd app sync api' }));

    const queued = daemon.spool.pending(INCIDENT).filter((e) => e.kind === 'action-decision');
    expect(queued).toHaveLength(1);
    const body = queued[0]!.body as {
      targetId: string;
      enforcement: string;
      decision: { outcome: string; ruleId?: string; classification: string };
    };
    expect(body.decision.outcome).toBe('denied');
    expect(body.decision.ruleId).toBe(REFUSE_DEPLOY.ruleId);
    expect(body.decision.classification).toBe('deploy');
    // The enforcement mode is on the record, so "every permission decision" does
    // not silently mean "every Full-tier permission decision".
    expect(body.enforcement).toBe('blocking');
    // ⚠️ AND NO COMMAND LINE ANYWHERE IN IT. `guardrails/classify.ts`'s rule:
    // classification + rule id only, never the text.
    expect(JSON.stringify(queued[0])).not.toContain('argocd');
  });

  it('ALLOWS an action no rule covers — exit 0, nothing on stdout', async () => {
    // The counter-case, and it is not decoration: a gate that refused everything
    // would pass every assertion above and would teach investigators to delete
    // the hook during an incident.
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_GATE_EVENT)).slice(1);

    const run = await runHook(argv, preToolUsePayload({ command: 'kubectl logs deploy/api --since=5m' }));
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe('');
  });

  it('ALLOWS a plain read with exit 0 and never emits permissionDecision: allow', async () => {
    // ⚠️ SILENCE IS THE CORRECT "NO OPINION". Emitting `permissionDecision:
    // "allow"` would AUTO-APPROVE a call the investigator's own permission rules
    // would have prompted about — Landfall weakening the harness in the name of
    // guarding it.
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_GATE_EVENT)).slice(1);

    const run = await runHook(
      argv,
      preToolUsePayload({ file_path: '/Users/someone/code/api/src/index.ts' }, 'Read'),
    );
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe('');
    expect(run.stdout).not.toContain('allow');
  });

  it('BLOCKS a require-human rule too, and points at the panel rather than refusing on its own', async () => {
    // A hook cannot HOLD a request open the way the Full tier's proxy can, so
    // the only honest answers are "block now, ask in the panel" or "let it
    // through and ask afterwards" — and the second is not a guardrail.
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_GATE_EVENT)).slice(1);

    const run = await runHook(argv, preToolUsePayload({ command: 'terraform apply -auto-approve' }));
    expect(run.exitCode).toBe(2);
    expect(run.stderr).toContain(HOLD_INFRA.reason);
    expect(run.stderr).toContain('Landfall panel');

    // T166: a human's answer belongs to the human's identity, so `held-for-human`
    // produces NO agent-attributed decision record.
    expect(daemon.spool.pending(INCIDENT).filter((e) => e.kind === 'action-decision')).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // (3) The fail directions, which are opposite on purpose
  // -------------------------------------------------------------------------

  it('fails OPEN when the daemon is gone — FR-040/SC-012, the one direction that must', async () => {
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_GATE_EVENT)).slice(1);
    await daemon.stop();
    stopped = true;

    const run = await runHook(argv, preToolUsePayload({ command: 'helm upgrade api ./chart' }));
    // ⚠️ THE INVESTIGATOR QUIT EDGE AND KEPT WORKING. A guardrail that survived
    // Edge's absence would be a guardrail that could strand somebody
    // mid-incident, and `pdp.ts`'s header names this as the ONE fail-open
    // direction.
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe('');
    // The reason is on stderr, which exit 0 keeps out of the model's context.
    expect(run.stderr).toContain('daemon-absent');
  });

  it('never refuses because a payload failed to parse', async () => {
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_GATE_EVENT)).slice(1);
    let stdout = '';
    let stderr = '';
    const exitCode = await main({
      argv,
      stdin: Readable.from(['{{{ not json']),
      stdout: (c) => {
        stdout += c;
      },
      stderr: (c) => {
        stderr += c;
      },
    });
    // Fail-closed in this design lives on the RULES, never on payload parsing —
    // a gate that refused whatever it could not read would block `ls` the first
    // time a host renamed a key.
    expect(exitCode).toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toBe('');
  });

  // -------------------------------------------------------------------------
  // (4) The capture hook is unchanged — it may never block anything
  // -------------------------------------------------------------------------

  it('the PostToolUse entry still exits 0 and writes nothing to stdout, even for a refused command', async () => {
    // ⚠️ THE TWO ROLES MUST NOT LEAK INTO EACH OTHER. A capture hook that ever
    // exited 2 would fail the investigator's turn on a tool call that already
    // ran — FR-013's exact prohibition — and one that wrote to stdout would be
    // injecting text into somebody's agent context.
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_HOOK_EVENT)).slice(1);
    expect(argv).not.toContain('--mode=gate');

    const run = await runHook(argv, postToolUsePayload('helm upgrade api ./chart --install'));
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe('');
    expect(daemon.status().capture.offered).toBe(1);
  });

  it('gates a PreToolUse payload even if it arrives at the capture-marked entry', async () => {
    // The union rule: either the baked `--mode=gate` or a pre-execution event
    // name makes it a gate. Both signals have to be lost before the guardrail
    // silently degrades into a capture hook that allows everything.
    attach();
    const argv = argvThroughRealShell(installedCommand(CLAUDE_CODE_HOOK_EVENT)).slice(1);
    const run = await runHook(argv, preToolUsePayload({ command: 'helm upgrade api ./chart' }));
    expect(run.exitCode).toBe(2);
    expect(run.stderr.trim()).toBe(REFUSE_DEPLOY.reason);
  });

  // -------------------------------------------------------------------------
  // (5) `status.guardrail` tells the truth about whether anything is enforcing
  // -------------------------------------------------------------------------

  it('reports enforcement as ADVISORY until the gate is registered, and BLOCKING after', () => {
    // ⚠️ THE SECOND HALF OF THE ORIGINAL FALSE CLAIM. `GuardrailRules.state()`
    // said `active` here from the moment the rule set was cached — before any
    // hook existed — and the panel rendered "refused before they run" off it.
    expect(daemon.status().guardrail.state).toBe('active');
    expect(daemon.status().guardrail.enforcement).toBe('advisory');

    attach();
    expect(daemon.status().guardrail).toMatchObject({ state: 'active', enforcement: 'blocking' });
  });

  it('goes back to ADVISORY when the investigator removes the hook by hand', () => {
    attach();
    expect(daemon.status().guardrail.enforcement).toBe('blocking');

    // `hook-gate.ts`'s limit (b), performed: the hook is a line in a file the
    // investigator owns. An in-memory "we attached once" flag would keep saying
    // `blocking` after this.
    const doc = settings();
    delete doc.hooks![CLAUDE_CODE_GATE_EVENT];
    writeFileSync(settingsPath(), `${JSON.stringify(doc, null, 2)}\n`);

    expect(daemon.status().guardrail.enforcement).toBe('advisory');
  });

  it('goes back to ADVISORY on detach', () => {
    attach();
    expect(daemon.status().guardrail.enforcement).toBe('blocking');
    expect(daemon.detachHarness('claude-code').outcome).toBe('detached');
    expect(daemon.status().guardrail.enforcement).toBe('advisory');
  });

  it('keeps the journal able to reverse BOTH entries', () => {
    attach();
    const targets = journal.read().records.map((r) => r.keyPath.join('.'));
    expect(new Set(targets)).toEqual(
      new Set([`hooks.${CLAUDE_CODE_GATE_EVENT}`, `hooks.${CLAUDE_CODE_HOOK_EVENT}`]),
    );
    daemon.detachHarness('claude-code');
    // Nothing of Landfall's left in the file — the residue SC-010 measures.
    expect(settings()).toEqual({});
  });
});

describe('FR-037 — the two fail directions are opposite, and the RULES fail closed', () => {
  // ⚠️ ITS OWN DAEMON, BECAUSE THE STATE UNDER TEST IS A CACHE THAT CANNOT BE
  // READ AT ALL — which is only reachable before anything has successfully read
  // it. `GuardrailRules` memoizes the parsed set, so corrupting the mirror row
  // after an `apply()` would test the in-memory copy, not the corruption.
  let dir: string;
  let workspaceDir: string;
  let daemon: EdgeDaemon;
  let bridgeScript: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-gate-unreadable-'));
    workspaceDir = join(dir, 'workspace');
    mkdirSync(workspaceDir, { recursive: true });
    bridgeScript = join(dir, 'hook-bridge.js');
    writeFileSync(bridgeScript, '// stand-in for the bundled bridge\n');

    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'u.sock'),
      lockPath: join(dir, 'run', 'u.pid'),
      dbPath: join(dir, 'mirror', 'u.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      workspaceDir,
      journalPath: join(dir, 'edge-changes.jsonl'),
      hookBridgeScript: bridgeScript,
      hookInterpreter: '/usr/bin/true',
    });
    await daemon.start();
    await daemon.joinRoom({
      apiBase: 'http://127.0.0.1:1',
      slug: 'stub-org',
      incidentId: INCIDENT,
      accessToken: 't',
      agentInstanceId: 'agent-1',
    });
    // A rule set that IS cached and CANNOT be parsed — the half-written-file
    // case. Distinct from "this org configured none", which is the common,
    // default-off state and must never refuse anything.
    daemon.store.setMeta('guardrail.config', '{ not json');
    expect(daemon.attachHarness('claude-code').outcome).toBe('attached');
  });

  afterEach(async () => {
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses every classified action when the rule set cannot be read', async () => {
    let stdout = '';
    let stderr = '';
    const exitCode = await main({
      argv: ['--host=claude-code', `--socket=${daemon.socketPath}`, '--mode=gate'],
      stdin: Readable.from([JSON.stringify(preToolUsePayload({ command: 'helm upgrade api ./chart' }))]),
      stdout: (c) => {
        stdout += c;
      },
      stderr: (c) => {
        stderr += c;
      },
    });
    // Fail CLOSED on the rules. A stale-or-broken set may never relax, and this
    // is the one refusal with no rule behind it.
    expect(exitCode).toBe(2);
    expect(stderr).toContain('cannot read');
    expect(stdout).toContain('"permissionDecision":"deny"');
  });

  it('still allows a plain read — the classifier says "no guardrail applies", not "unknown"', async () => {
    const exitCode = await main({
      argv: ['--host=claude-code', `--socket=${daemon.socketPath}`, '--mode=gate'],
      stdin: Readable.from([
        JSON.stringify(preToolUsePayload({ file_path: '/tmp/x.ts' }, 'Read')),
      ]),
      stdout: () => undefined,
      stderr: () => undefined,
    });
    // ⚠️ AN UNREADABLE RULE SET IS NOT A REASON TO REFUSE A READ. `pdp.ts` fails
    // closed on what it CAN classify; `guardrails/classify.ts` returns
    // `undefined` for a read, and a gate that refused those would have
    // investigators deleting the hook mid-incident.
    expect(exitCode).toBe(0);
  });

  it('reports the rule set as STALE rather than active while it cannot be read', () => {
    expect(daemon.status().guardrail.state).toBe('stale');
    // …and enforcement is real, because the hook IS registered: the pair says
    // "we are refusing, using rules we cannot vouch for", which is the honest
    // reading of this state.
    expect(daemon.status().guardrail.enforcement).toBe('blocking');
  });
});

describe('FR-037 — a harness whose hooks cannot deny is never presented as enforcing', () => {
  let dir: string;
  let daemon: EdgeDaemon;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-gate-advisory-'));
    daemon = new EdgeDaemon({
      socketPath: join(dir, 'run', 'a.sock'),
      lockPath: join(dir, 'run', 'a.pid'),
      dbPath: join(dir, 'mirror', 'a.db'),
      spoolDir: join(dir, 'spool'),
      keyStore: new InMemoryMirrorKeyStore(),
      workspaceDir: join(dir, 'workspace'),
      journalPath: join(dir, 'edge-changes.jsonl'),
    });
    await daemon.start();
    await daemon.joinRoom({
      apiBase: 'http://127.0.0.1:1',
      slug: 'stub-org',
      incidentId: INCIDENT,
      accessToken: 't',
      agentInstanceId: 'agent-1',
    });
    daemon.guardrails.apply({
      enabled: true,
      version: 1,
      asOf: new Date().toISOString(),
      rules: [REFUSE_DEPLOY],
    });
  });

  afterEach(async () => {
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('a cursor session WARNS and exits 0 — it never emits a blocking exit code', () => {
    // Structural rather than documentary: there is no branch in which an
    // advisory session emits `2`, so "we reported a block that did not happen"
    // is unreachable rather than merely discouraged.
    const verdict = daemon.onHookGate('cursor', { name: 'Bash', command: 'helm upgrade api ./chart' });
    expect(verdict.action).toBe('warn');
    expect(verdict.exitCode).toBe(0);
    expect(verdict.message).toContain('NOT stopped');
  });

  it('an unmeasured host is advisory — an unmeasured capability is an absent one', () => {
    expect(daemon.guardrailEnforcement('some-new-harness')).toBe('advisory');
  });
});
