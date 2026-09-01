// hook-bridge.ts — the process Claude Code actually executes on its hooks, and
// the only thing that ever puts a REAL tool call into `CapturePipeline` or in
// front of the guardrail PDP.
//
// It is deliberately tiny. It reads one JSON document from stdin, forwards it to
// the workspace's daemon over the same Unix socket the panel uses, and exits.
// Every decision about what that payload MEANS — which host shape it is, whether
// it is meaningful, what gets redacted, whether it is published, whether a rule
// refuses it — belongs to the daemon, where it is testable and where the
// counters live.
//
// ── TWO ROLES, AND THEY ARE OPPOSITE AT THE PROCESS BOUNDARY ───────────────
//
// `--mode=capture` (the default, `PostToolUse`) is FIRE AND FORGET. It reports
// what a tool call DID, it must never delay or fail the investigator's turn, and
// it writes nothing to stdout.
//
// `--mode=gate` (`PreToolUse`) is a QUESTION WITH A VERDICT. It runs BEFORE the
// tool and Claude Code is blocked on its answer, so this is the one path where
// stdout and the exit code are the product rather than noise. FR-037's whole
// Default-tier claim — *"the same refusal, where the harness's lifecycle hooks
// can return a synchronous deny"* — is this branch and nothing else.
//
// ⚠️ THE DENY CONTRACT WAS READ OUT OF THE SHIPPED CLAUDE CODE 2.1.246 BUNDLE,
// NOT OUT OF DOCUMENTATION, and there are exactly two paths:
//
//   1. EXIT CODE 2. Its own hook description says *"Before tool execution / Exit
//      code 2 - show stderr to model and block tool call"*, and its result
//      handler is `if (status === 2) { yield { blockingError: { blockingError:
//      "[…]: " + stderr }, outcome: "blocking" }; return; }` — note the
//      `return`: on exit 2 stdout is never parsed, and STDERR is the sentence
//      the model is shown.
//   2. STDOUT JSON. `{"hookSpecificOutput": {"hookEventName": "PreToolUse",
//      "permissionDecision": "deny", "permissionDecisionReason": "…"}}` maps to
//      `permissionBehavior = "deny"` with the reason as the blocking error. This
//      is the non-deprecated path (`decision: "block"` is documented as
//      deprecated for PreToolUse) and it is also the only way to hand the model
//      a NON-blocking sentence, through `additionalContext`.
//
// ⚠️ SO A REFUSAL EMITS BOTH, AND THAT IS A FAIL-SAFE RATHER THAN BELT AND
// BRACES FOR ITS OWN SAKE. Each path alone has a way to be silently ignored: the
// JSON is dropped if it fails the host's schema check (a schema Landfall does
// not own), and an exit code could be reinterpreted by a future release. They
// fail INDEPENDENTLY and both mean deny, so the guardrail degrades only if BOTH
// are ignored — whereas picking one and being wrong degrades to "allowed
// silently", which is the failure this file exists to remove. Because exit 2
// makes stderr model-visible, a denying run puts the refusal reason and NOTHING
// ELSE on stderr.
//
// ⚠️ AND `permissionDecision: "allow"` IS NEVER EMITTED. Not on an allow, not on
// an advisory warn. It would AUTO-APPROVE a tool call the investigator's own
// permission rules would have prompted about — Landfall would be weakening the
// harness's protections in the name of a guardrail. Silence is the correct
// "no opinion", and the advisory sentence rides `additionalContext`, which
// changes no permission at all.
//
// ── IT MUST NEVER BREAK THE INVESTIGATOR'S TOOL CALL ───────────────────────
//
// This is the outermost layer of FR-013's rule — *"if capture cannot keep up,
// capture is dropped, not the investigator's work"* — and it is the layer where
// the rule is easiest to violate, because here a failure is not a dropped entry:
// it is a non-zero exit inside the harness somebody is using to fix an outage.
// `pipeline.ts` applies the same discipline one layer in (`offer()` is
// synchronous, bounded and non-throwing); this file applies it at the process
// boundary:
//
//   • NO uncaught throw. Every path is wrapped, including argv parsing and JSON
//     parsing of a payload another program wrote.
//   • EXIT 0 UNLESS THE DAEMON RETURNED A DENY. A daemon that quit is the
//     SC-012 case — the investigator keeps working and Landfall simply is not
//     instrumenting them — and it must look identical to the harness whether
//     Edge is there or not. `pdp.ts`'s header states this direction as a rule:
//     fail CLOSED on the rules, fail OPEN only on the daemon's own absence.
//     Exit 2 is reachable from exactly one place: a verdict the daemon actually
//     returned, saying `deny`.
//   • NOTHING ON STDOUT IN CAPTURE MODE, EVER. Claude Code reads a hook's
//     stdout: JSON is interpreted as hook control output and non-JSON is
//     surfaced to the model as context. A capture bridge that printed a
//     diagnostic would be injecting text into somebody's agent turn.
//   • BOUNDED. A half-open socket cannot hold the turn: the request times out
//     and — in gate mode — the call is ALLOWED, which is the same trade FR-013
//     and FR-040 already made.
import { createInterface } from 'node:readline';

import { DaemonRpcClient, DaemonUnavailableError } from '../../panel/rpc-client';
import { socketPathFor, workspaceKey } from '../ipc/socket-path';
import type { HookEventAck, HookGateVerdictResult } from '../ipc/protocol';
// ⚠️ THE LEAF, NOT `./hooks`. `hooks/index.ts` reaches `capture/classify.ts` and
// therefore `@landfall/contracts` (24 modules and zod) at runtime, and this
// process is spawned on EVERY TOOL CALL. `pre-events.ts` imports nothing and
// answers the one question this file has to ask before choosing a verb.
import { isPreExecutionEvent } from './hooks/pre-events';

/**
 * ⚠️ THE RPC CLIENT IS REUSED FROM `panel/rpc-client.ts` RATHER THAN REWRITTEN,
 * and that is a deliberate direction of dependency rather than an accident. It
 * imports `node:net`, `ipc/protocol` and `ipc/socket-path` and nothing else —
 * no `electron`, no renderer, nothing panel-shaped — and it already encodes the
 * newline-delimited JSON-RPC 2.0 framing plus the `sun_path` length check that
 * `ipc/socket-path.ts`'s header records this project having already paid for
 * once. A second client here would be a second framing to keep in step with the
 * server, and the first time they disagreed the symptom would be a capture that
 * silently stopped arriving — or, on the gate path, a guardrail that silently
 * stopped being asked.
 *
 * ⚠️ AND IT ALREADY DOES REQUEST→RESPONSE. The gate needs a synchronous verdict,
 * and it needed no new transport to get one: `call()` writes one framed request
 * and resolves on the framed reply. What the gate adds is a *use* of the answer,
 * not a mechanism.
 */

/** How long the bridge waits for the daemon before giving up on this entry.
 * Well inside the hook's own timeout (`harness/install-hooks.ts`), so the drop
 * decision — and, in gate mode, the fail-open allow — is made here, where it can
 * be a clean exit 0, rather than by the harness killing us. */
export const HOOK_BRIDGE_TIMEOUT_MS = 2_000;

/** Claude Code names the event in its own payload; this is the fallback for a
 * host that does not, and the value the installer's argv can pin. */
export const DEFAULT_HOOK_EVENT = 'PostToolUse';

/** Which half of the Default tier this process is. See the file header. */
export type HookBridgeMode = 'capture' | 'gate';

export interface HookBridgeArgs {
  /** Which harness this hook was installed into. NEVER auto-detected — Claude
   * Code does not tell a hook command who invoked it, so the installer bakes it
   * into argv (`harness/install-hooks.ts`). */
  host: string;
  /** The daemon socket, baked in by the installer. Absent falls back to the same
   * derivation the panel uses. */
  socketPath?: string;
  /** Overrides the event name read from the payload. */
  event?: string;
  /**
   * The role the INSTALLER baked in. `undefined` means "not stated", which is
   * not the same as `capture`: the actual role is the UNION of this and what the
   * payload's own event name says (see {@link resolveMode}), so a lost `--mode`
   * still gates and a renamed event still gates.
   */
  mode?: HookBridgeMode;
  timeoutMs: number;
}

/**
 * Parse `--key=value` argv.
 *
 * Total and non-throwing: an argv this does not recognize yields the defaults
 * rather than an error, because the alternative is a hook that fails inside
 * somebody's harness over a flag typo.
 */
export function parseHookBridgeArgv(argv: readonly string[]): HookBridgeArgs {
  const values = new Map<string, string>();
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq === -1) continue;
    values.set(arg.slice(2, eq), arg.slice(eq + 1));
  }
  const timeout = Number(values.get('timeout-ms'));
  const mode = values.get('mode');
  return {
    host: values.get('host') || 'claude-code',
    ...(values.get('socket') ? { socketPath: values.get('socket')! } : {}),
    ...(values.get('event') ? { event: values.get('event')! } : {}),
    // Only the two known values are honoured. An unrecognized `--mode` is
    // treated as unstated rather than as an error, and the payload then decides
    // — the same "a flag typo must not fail somebody's tool call" rule the
    // timeout above follows.
    ...(mode === 'gate' || mode === 'capture' ? { mode } : {}),
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : HOOK_BRIDGE_TIMEOUT_MS,
  };
}

/**
 * Which role this delivery is, from BOTH signals.
 *
 * ⚠️ THE UNION, AND THE DIRECTION MATTERS. Either the installer's baked
 * `--mode=gate` or a payload whose event name this host treats as
 * pre-execution makes it a gate. One signal has to survive for the guardrail to
 * be consulted; both have to be lost for it to silently degrade into a capture
 * hook that allows everything.
 *
 * An explicit `--mode=capture` does NOT override a pre-execution event name: a
 * `PreToolUse` payload arriving at a capture-marked entry is a
 * misconfiguration, and of the two readings ("gate it" / "ignore it") only the
 * first fails safe.
 */
export function resolveMode(args: HookBridgeArgs, host: string, event: string): HookBridgeMode {
  if (args.mode === 'gate') return 'gate';
  return isPreExecutionEvent(host, event) ? 'gate' : 'capture';
}

/**
 * The daemon socket for the workspace this hook fired in.
 *
 * `process.cwd()` inside a hook command IS the project directory
 * (`EDGE_AGENT_INTEGRATION.md` §6.1.1), so the same
 * `sha256(realpath(cwd))[0..16]` derivation the panel uses lands on the same
 * socket — but ONLY when the daemon's own cwd was that directory too. Under
 * launchd it is not, which is exactly why the installer bakes the real path into
 * argv and this is the fallback rather than the primary. Returns `undefined`
 * instead of throwing when the derived path is unusable (an over-long
 * `XDG_STATE_HOME`); there is nowhere useful to report that from inside a hook.
 */
export function defaultSocketPath(cwd: string = process.cwd()): string | undefined {
  try {
    return socketPathFor(workspaceKey(cwd));
  } catch {
    return undefined;
  }
}

export interface HookBridgeOutcome {
  /** How many normalized events the daemon accepted. `0` is an ordinary
   * outcome — an event this host does not treat as post-execution, or capture
   * dropped for backpressure — and is not an error. Always `0` in gate mode,
   * which captures nothing. */
  accepted: number;
  /** Which role this delivery took. */
  mode: HookBridgeMode;
  /** The daemon's verdict, in gate mode, when one was obtained. Absent means the
   * call was allowed by DEFAULT — no daemon, no verdict, nothing classifiable —
   * which is the fail-open-on-absence direction FR-040/SC-012 require. */
  verdict?: HookGateVerdictResult;
  /** Why nothing was sent, when nothing was. Never printed to stdout. */
  skipped?: string;
}

/**
 * The whole bridge, as a function.
 *
 * Exported and driven directly by `test/hook-bridge.spec.ts` against a REAL
 * `EdgeDaemon` on a real socket. Spawning the built bundle as a subprocess would
 * test the same JSON-RPC round trip plus a build step, and would leave the
 * interesting assertions (did the capture pipeline actually receive it? did the
 * PDP actually refuse?) on the far side of a process boundary the test cannot
 * see into.
 */
export async function runHookBridge(input: {
  argv: readonly string[];
  stdin: string;
  log?: (message: string) => void;
}): Promise<HookBridgeOutcome> {
  const args = parseHookBridgeArgv(input.argv);

  let payload: unknown;
  let parsed = true;
  try {
    payload = JSON.parse(input.stdin) as unknown;
  } catch {
    parsed = false;
  }

  const event = args.event ?? eventNameOf(payload) ?? DEFAULT_HOOK_EVENT;
  // Resolved BEFORE any early return, so a malformed payload on a gate-marked
  // entry still reports itself as a gate delivery rather than as a capture one.
  // The outcome is the same either way — allow — but the two are different
  // facts and only one of them is worth a diagnostic.
  const mode = resolveMode(args, args.host, event);

  if (!parsed) {
    // Malformed stdin is a gap, which is a counted, expected outcome — never a
    // failed tool call, and never a refusal: fail-closed in this design lives on
    // the RULES, never on payload parsing (`capture/hooks/types.ts`).
    return { accepted: 0, mode, skipped: 'the hook payload was not JSON' };
  }

  const socketPath = args.socketPath ?? defaultSocketPath();
  if (!socketPath) {
    return {
      accepted: 0,
      mode,
      skipped: 'no daemon socket path could be derived for this workspace',
    };
  }

  const client = new DaemonRpcClient({ socketPath, timeoutMs: args.timeoutMs });

  try {
    if (mode === 'gate') {
      const verdict = await client.call<HookGateVerdictResult>('hookGate', {
        host: args.host,
        event,
        payload,
      });
      const validated = validateVerdict(verdict);
      if (!validated) {
        return { accepted: 0, mode, skipped: 'the daemon returned an unusable gate verdict' };
      }
      return { accepted: 0, mode, verdict: validated };
    }

    const ack = await client.call<HookEventAck>('hookEvent', {
      host: args.host,
      event,
      payload,
    });
    return { accepted: typeof ack?.accepted === 'number' ? ack.accepted : 0, mode };
  } catch (error) {
    // ⚠️ INCLUDING `daemon-absent`, AND INCLUDING ON THE GATE PATH. Edge not
    // running is not a failure of the investigator's tool call; FR-040/SC-012
    // require it to be invisible to them, and `pdp.ts`'s header names this as
    // the ONE direction that fails open. A guardrail that survived Edge's
    // absence would be a guardrail that could strand somebody mid-incident.
    const message =
      error instanceof DaemonUnavailableError
        ? `${error.kind}: ${error.message}`
        : error instanceof Error
          ? error.message
          : String(error);
    input.log?.(`${mode} hook: ${message}`);
    return { accepted: 0, mode, skipped: message };
  }
}

/**
 * Re-check a verdict that arrived over a socket.
 *
 * ⚠️ UNTRUSTED INPUT, RE-VALIDATED AT THE BOUNDARY — the same rule
 * `ipc/acp-verbs.ts` applies in the opposite direction, and for a sharper
 * reason here: this value decides whether a tool call runs. The one invariant
 * that is enforced rather than trusted is the pairing — a `deny` MUST carry exit
 * 2 and a non-`deny` MUST carry exit 0. A `deny` with exit 0 would be a refusal
 * that does not refuse (reported blocked, actually ran); an `allow` with exit 2
 * would block something no rule refused. Both are rejected outright rather than
 * repaired, because a verdict this shape cannot be trusted about the rest of its
 * fields either.
 */
export function validateVerdict(value: unknown): HookGateVerdictResult | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const action = record.action;
  if (action !== 'allow' && action !== 'deny' && action !== 'warn') return undefined;
  const exitCode = record.exitCode;
  if (exitCode !== 0 && exitCode !== 2) return undefined;
  if ((action === 'deny') !== (exitCode === 2)) return undefined;
  const message = typeof record.message === 'string' ? record.message : undefined;
  // A deny with no sentence would leave the model to guess, and a guessing model
  // retries with a variation — one refused destructive action turning into
  // several attempts at one (`pdp.ts`'s `refusalMeta`).
  if (action === 'deny' && !message) return undefined;
  return {
    action,
    exitCode,
    ...(message ? { message } : {}),
    enforcement: typeof record.enforcement === 'string' ? record.enforcement : 'advisory',
    outcome: typeof record.outcome === 'string' ? record.outcome : 'unknown',
  };
}

/** What the hook process writes and exits with. Separated from the I/O so the
 * spec can assert the exact bytes Claude Code will read, rather than asserting
 * that some function was called. */
export interface HookBridgeEmission {
  /** Written verbatim to stdout. Empty in capture mode, always. */
  stdout: string;
  /** Written verbatim to stderr. On a deny this is the model-visible message and
   * carries the refusal reason ALONE — no diagnostics, because exit 2 makes this
   * stream part of the agent's context. */
  stderr: string;
  exitCode: 0 | 2;
}

/**
 * Turn one outcome into the exact bytes and exit code the harness reads.
 *
 * ⚠️ THE ONLY PLACE `2` IS PRODUCED, AND IT IS PRODUCED FROM A VERDICT THAT SAID
 * `deny`. Every other path — capture mode, no verdict, an advisory warn, a
 * daemon that never answered, a payload that did not parse — exits 0.
 */
export function emissionFor(
  outcome: HookBridgeOutcome,
  diagnostics: readonly string[] = [],
): HookBridgeEmission {
  const notes = diagnostics.map((line) => `[landfall-edge] ${line}\n`).join('');

  if (outcome.mode !== 'gate') {
    // Capture mode: nothing on stdout, ever. Diagnostics go to stderr, which the
    // harness shows only in debug mode.
    return { stdout: '', stderr: notes, exitCode: 0 };
  }

  const verdict = outcome.verdict;
  if (!verdict || verdict.action === 'allow') {
    return { stdout: '', stderr: notes, exitCode: 0 };
  }

  if (verdict.action === 'warn') {
    // ⚠️ NO `permissionDecision`, ON PURPOSE. An advisory session must not touch
    // the permission behaviour at all — emitting `allow` here would auto-approve
    // a call the investigator's own rules would have prompted about, so Landfall
    // would be WEAKENING the harness while reporting that it is guarding it.
    // `additionalContext` tells the model what was recorded and changes nothing.
    return {
      stdout: `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          additionalContext: verdict.message,
        },
      })}\n`,
      stderr: notes,
      exitCode: 0,
    };
  }

  // Deny: both paths, and stderr carries the reason ALONE.
  const reason = verdict.message ?? 'Refused by a Landfall guardrail.';
  return {
    stdout: `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
      // Read by the exit-2 handler's `e.reason` fallback and by the older
      // `decision` path; harmless where neither is consulted.
      reason,
    })}\n`,
    stderr: `${reason}\n`,
    exitCode: 2,
  };
}

/** Claude Code stamps `hook_event_name` into every hook payload. Read rather
 * than assumed, so a single installed entry keeps working if the host starts
 * routing a second event through the same command. */
function eventNameOf(payload: unknown): string | undefined {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  const name = record.hook_event_name ?? record.hookEventName;
  return typeof name === 'string' && name.length > 0 ? name : undefined;
}

/**
 * Drain stdin completely.
 *
 * A hook payload carrying a large tool response arrives in several chunks, and
 * parsing the first one is how a bridge silently captures nothing for exactly
 * the tool calls worth capturing. Resolves with whatever arrived if the stream
 * ends early; never rejects.
 */
export async function readAllStdin(
  stream: NodeJS.ReadableStream = process.stdin,
): Promise<string> {
  return new Promise<string>((resolve) => {
    let raw = '';
    // `readline` rather than a raw `data` listener so a stream already in
    // flowing/paused state behaves the same either way.
    const reader = createInterface({ input: stream, crlfDelay: Infinity });
    reader.on('line', (line) => {
      raw += line;
    });
    reader.on('close', () => resolve(raw));
    reader.on('error', () => resolve(raw));
  });
}

/** The process's three I/O edges, injectable so the spec can drive the REAL
 * entry point — the same function Claude Code runs — with a real payload and
 * assert the exact bytes and exit code, rather than asserting that some inner
 * function was called. Defaults are the real process streams. */
export interface HookProcessIo {
  argv?: readonly string[];
  stdin?: NodeJS.ReadableStream;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
}

/**
 * The process entry point. Never throws; writes to stdout only in gate mode;
 * returns non-zero only on a deny the daemon actually returned. See this file's
 * header for why each of those three is load-bearing.
 */
export async function main(io: HookProcessIo = {}): Promise<0 | 2> {
  // ⚠️ DIAGNOSTICS ARE COLLECTED, NOT STREAMED, because in gate mode stderr may
  // become the sentence the MODEL reads (exit 2 hands stderr to it verbatim).
  // Interleaving a socket diagnostic with a refusal reason would put Landfall's
  // internals into somebody's agent context.
  const diagnostics: string[] = [];
  let emission: HookBridgeEmission = { stdout: '', stderr: '', exitCode: 0 };
  try {
    const stdin = await readAllStdin(io.stdin ?? process.stdin);
    const outcome = await runHookBridge({
      argv: io.argv ?? process.argv.slice(2),
      stdin,
      log: (message) => diagnostics.push(message),
    });
    emission = emissionFor(outcome, diagnostics);
  } catch (error) {
    // Whatever went wrong here, it is not a reason to fail the investigator's
    // tool call: exit 0, say so on stderr only.
    emission = { stdout: '', stderr: `[landfall-edge] hook failed: ${String(error)}\n`, exitCode: 0 };
  }
  const out = io.stdout ?? ((chunk: string): void => void process.stdout.write(chunk));
  const err = io.stderr ?? ((chunk: string): void => void process.stderr.write(chunk));
  if (emission.stdout) out(emission.stdout);
  if (emission.stderr) err(emission.stderr);
  return emission.exitCode;
}

// Run only when executed directly, never on import — the same guard
// `daemon/main.ts` uses, and for the same reason: `test/hook-bridge.spec.ts`
// imports this module.
if (require.main === module) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
