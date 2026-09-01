// install-hooks.ts — the Default tier's TWO real hook registrations in Claude
// Code: `PostToolUse` pointed at Edge's capture bridge, and `PreToolUse` pointed
// at the guardrail GATE (FR-008/FR-033/FR-037/FR-044).
//
// ⚠️ WHAT THIS CLOSES. `capture/pipeline.ts` (classify → redact → summarize →
// spool → post) and `main.ts`'s `onHookEvent` were both fully built and unit
// tested, and NOTHING CALLED THEM from a real harness: no hook was ever
// registered in any host's configuration, so the Default tier could capture
// exactly nothing outside a test. This module is the missing half — it writes
// the entry that makes a real `claude` process hand Edge a real tool call.
//
// ⚠️ AND THE SAME HOLE EXISTED ON THE GUARDRAIL SIDE, ONE LEVEL WORSE, WHICH IS
// WHY THIS FILE NOW WRITES TWO ENTRIES. `guardrails/hook-gate.ts`'s
// `evaluateHookGate` and `main.ts`'s `onHookGate` were built, tested and
// CALLED BY NOTHING — while `GuardrailRules.state()` reported `active` and
// `harness/discover.ts` told the investigator, in the picker copy they read
// before choosing a tier, that *"Claude Code's pre-execution hook can refuse a
// tool call, so guardrails at this tier really do block."* No pre-execution hook
// was installed, so nothing was consulted before a tool ran and nothing blocked.
// A capture gap loses a timeline entry; a gate that reports itself as active and
// is not registered is the failure FR-037 exists to prevent, announcing itself
// as the protection against that failure.
//
// ⚠️ THE DENY CONTRACT IS READ OUT OF THE SHIPPED BINARY, NOT OUT OF DOCS.
// Claude Code 2.1.246's own hook description strings — *"Before tool execution /
// Exit code 2 - show stderr to model and block tool call"* — and its result
// handler (`if (status === 2) yield { blockingError: …, outcome: "blocking" }`,
// which RETURNS BEFORE stdout is parsed) are one path; the non-deprecated JSON
// path is the other: `hookSpecificOutput: { hookEventName: "PreToolUse",
// permissionDecision: "allow"|"deny"|"ask", permissionDecisionReason }`.
// `capture/hook-bridge.ts` emits BOTH on a refusal, and the reason is in its
// header. Nothing here invents a mechanism.
//
// ⚠️ THE GATE IS WRITTEN FIRST, AND THE ORDER IS A SAFETY PROPERTY RATHER THAN
// A STYLE. Two registrations mean a partial write is possible (a disk that fills
// between them). Of the two halves, "capture installed, gate missing" is exactly
// the state that reports protection it does not have; "gate installed, capture
// missing" is a thinner product that still refuses correctly. So the dangerous
// half is the one that cannot happen: the gate lands first, and a failure on
// either registration is reported as a failed attach rather than a quiet
// partial one.
//
// ⚠️ CLAUDE CODE ONLY, DELIBERATELY, AND THE OTHER TWO ARE NOT STUBBED HERE.
// `capture/hooks/index.ts` carries adapters for three hosts, and T003 measured a
// post-execution event on all three — but Codex's hook subsystem is behind a
// feature flag (`readCodexHooksFlag`), and a writer that "supports" a host whose
// config it has never actually round-tripped is a change to somebody's editor
// configuration backed by a guess. One host, verified end to end, beats three
// asserted. `attach` refuses the other two BY NAME rather than silently
// no-opping — see `ipc/write-verbs.ts`.
//
// ⚠️ THE SCHEMA BELOW IS THE REAL ONE, VERIFIED AGAINST A LIVE 2.1.246, NOT THE
// FLATTER `{command, args}` SHAPE `test/sc010-residue.spec.ts` uses. Claude Code
// stores a per-event list of matcher GROUPS:
//
//   { "hooks": { "PostToolUse": [ { "matcher": "*",
//                                   "hooks": [ { "type": "command",
//                                                "command": "…" } ] } ] } }
//
// `sc010-residue.spec.ts`'s fixtures are SCHEMATIC — they exercise prune and
// journal behaviour on an arbitrary list, and nothing there claims to describe
// the external contract. `external/landfall-cli`'s `matcherGroupRegistrations`
// (`internal/hooks/hosts/hosts.go:93`) writes the same matcher-group shape this
// module does, which is the second, independent confirmation.
//
// ⚠️ EVERY WRITE GOES THROUGH `ChangeJournal.writeRegistration`, NEVER THROUGH
// `writeJsonPretty` DIRECTLY. That is what makes this reversible (FR-044): the
// journal appends the intent BEFORE the write and the confirmation after, and it
// is idempotent by byte-equality, so a second attach appends no second copy.
// This module therefore contains no merge logic of its own — a second answer to
// "what did Edge write here?" is exactly what the journal exists to prevent.
//
// ⚠️ AND IT APPENDS. A user's own `PostToolUse` hooks are somebody else's
// configuration; `sc010-residue.spec.ts` already asserts uninstall leaves them
// untouched, and install has the same duty in the opposite direction.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ACTION_ALREADY_INSTALLED,
  ACTION_CONFLICT,
  ACTION_WRITE,
  type JsonValue,
} from '../../uninstall/json-merge';
import { applyReversal, planReversal } from '../../uninstall/reverse';
import type { ChangeJournal } from './change-journal';

/**
 * What an installed entry is FOR.
 *
 * ⚠️ TWO ROLES, TWO EVENTS, TWO BEHAVIOURS AT THE PROCESS BOUNDARY, AND THEY MUST
 * NOT BE COLLAPSED. A `capture` hook is fire-and-forget and always exits 0 — it
 * summarizes what a tool call DID and may never delay or fail the investigator's
 * turn (FR-013). A `gate` hook is a synchronous question with a verdict — it
 * decides whether a tool call HAPPENS (FR-037). One command with a runtime
 * branch would put the blocking exit code one bug away from the capture path.
 */
export const HOOK_ROLES = ['capture', 'gate'] as const;
export type HookRole = (typeof HOOK_ROLES)[number];

/** The POST-execution event: capture summarizes what a tool call DID. */
export const CLAUDE_CODE_HOOK_EVENT = 'PostToolUse';

/**
 * The PRE-execution event: the guardrail gate decides whether it HAPPENS.
 *
 * Spelled exactly as the host spells it. `capture/hooks/claude-code.ts`'s
 * `CLAUDE_CODE_PRE_EVENTS` is the dispatch side of the same fact and the spec
 * asserts the two agree — a registration under an event name the bridge does not
 * recognize would install cleanly, fire on every tool call, and decide nothing.
 */
export const CLAUDE_CODE_GATE_EVENT = 'PreToolUse';

/** Where the list of matcher groups lives. SEGMENTS, never a dotted string —
 * see `json-merge.ts`'s `getPath`. */
export const CLAUDE_CODE_HOOK_KEY_PATH: readonly string[] = ['hooks', CLAUDE_CODE_HOOK_EVENT];

/** The gate's own key path. A SEPARATE list under a separate event, so removing
 * one never disturbs the other and the journal has one record per registration. */
export const CLAUDE_CODE_GATE_KEY_PATH: readonly string[] = ['hooks', CLAUDE_CODE_GATE_EVENT];

/** Both key paths Edge owns in a Claude Code settings file, in install order —
 * the gate first. Declared once so install, uninstall and the
 * "is the gate actually there?" probe can never disagree about what "our
 * entries" means. */
export const CLAUDE_CODE_REGISTRATIONS: ReadonlyArray<{
  role: HookRole;
  event: string;
  keyPath: readonly string[];
}> = [
  { role: 'gate', event: CLAUDE_CODE_GATE_EVENT, keyPath: CLAUDE_CODE_GATE_KEY_PATH },
  { role: 'capture', event: CLAUDE_CODE_HOOK_EVENT, keyPath: CLAUDE_CODE_HOOK_KEY_PATH },
];

/**
 * Every tool, for BOTH entries.
 *
 * Narrowing it would be a silent capture gap: the Default tier's whole claim is
 * that the room sees what the investigator's agent actually did, and a matcher
 * listing today's tool names would quietly stop covering a tool added next
 * release. Relevance is decided downstream, by `capture/classify.ts` and
 * `capture/meaningfulness.ts`, where it is visible and counted.
 *
 * ⚠️ ON THE GATE IT IS STRICTER THAN THAT: A NARROWED MATCHER IS AN ENFORCEMENT
 * GAP, NOT A REPORTING GAP. `hook-gate.ts`'s limit (a) already says a
 * destructive action taken through a tool the hook never observes is
 * unreachable rather than merely slower — the CLI's own `PreToolUse` entry is
 * `Bash`-only for exactly this reason and could not gate a `Write`. `*` is what
 * keeps that limit down to "events Claude Code does not route through
 * PreToolUse" rather than "tools somebody forgot to list". What may run is then
 * decided by `guardrails/classify.ts` + `pdp.ts`, where a read classifies as
 * nothing and is allowed.
 */
export const CLAUDE_CODE_HOOK_MATCHER = '*';

/**
 * Seconds Claude Code waits for the bridge before abandoning it.
 *
 * Deliberately small. FR-013 says capture is dropped rather than the
 * investigator's turn, and this is that rule expressed in the ONE place the
 * investigator's turn can actually be held up — a bound inside `hook-bridge.ts`
 * cannot help if the process never gets scheduled. Five seconds is far above the
 * sub-millisecond local-socket write this does and far below anything a person
 * would call a stall.
 *
 * ⚠️ THE SAME NUMBER ON THE GATE, AND IT IS NEVER THE THING THAT DECIDES. The
 * bridge's own `HOOK_BRIDGE_TIMEOUT_MS` (2s) is well inside it, so a
 * daemon that stops answering resolves as the bridge's clean exit-0 allow rather
 * than as the harness killing a hook mid-verdict. That ordering is deliberate:
 * the fail-OPEN-on-absence direction FR-040/SC-012 require has to be a decision
 * Landfall makes, in a place that can log it, not an accident of whose timer
 * fired first.
 */
export const CLAUDE_CODE_HOOK_TIMEOUT_SECONDS = 5;

/** `<workspace>/.claude/settings.json` — PROJECT settings, not `~/.claude`.
 *
 * The daemon is one per workspace (`ipc/socket-path.ts`), the capture it feeds is
 * scoped to the incident that workspace is attached to, and a hook written into
 * the user-level file would fire in every unrelated repository that person opens
 * for the rest of the day. Project scope is the honest scope for a
 * workspace-scoped daemon. */
export function claudeCodeSettingsPath(workspaceDir: string): string {
  return join(workspaceDir, '.claude', 'settings.json');
}

/**
 * POSIX single-quote quoting.
 *
 * Not decoration: the interpreter's real path in a shipped install is
 * `/Applications/Landfall Edge.app/Contents/MacOS/Landfall Edge`, and Claude Code
 * runs a hook `command` through a shell. Unquoted, that is four arguments and the
 * hook silently never runs. `'` is closed, escaped and reopened, which is the
 * only form that is safe for every byte.
 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface HookCommandInput {
  /** The interpreter. In a packaged install this is the app binary itself, run
   * as Node — see {@link claudeCodeHookCommand}. */
  interpreter: string;
  /** Absolute path of the bundled `hook-bridge.js`. */
  bridgeScript: string;
  /** Baked in rather than detected: Claude Code does not tell a hook command
   * which harness invoked it, and a bridge that guessed would mis-normalize the
   * first payload whose shape two hosts happen to share. */
  host: string;
  /** The daemon's ACTUAL socket path, baked in for the same class of reason.
   * The bridge can derive one from `process.cwd()` — and does, as a fallback —
   * but the daemon that installed this hook knows its own socket exactly, and a
   * daemon started by launchd with a different cwd would derive a different
   * workspace key and be unreachable through a path nobody could see was wrong. */
  socketPath: string;
  /**
   * Which half of the Default tier this entry is.
   *
   * ⚠️ BAKED IN, FOR THE SAME REASON `host` IS, AND IT IS THE *SAFE* SIGNAL OF
   * TWO. The bridge also reads the role out of the payload's own
   * `hook_event_name`, and takes the UNION: either signal saying "this is a
   * gate" makes it a gate. A registration whose `--mode` was lost would still
   * gate on the payload; a payload whose event name changed would still gate on
   * `--mode`. Both have to fail before the gate silently degrades into a capture
   * hook that allows everything, which is the failure this whole file exists to
   * remove.
   *
   * Omitted for `capture`, which is the bridge's default — so the capture
   * command an older Edge wrote and the one this Edge writes stay byte-identical
   * and an upgrade appends nothing.
   */
  role?: HookRole;
}

/**
 * The exact shell command written into `settings.json`.
 *
 * ⚠️ `ELECTRON_RUN_AS_NODE=1` PLUS THE APP BINARY AS INTERPRETER. The bridge is a
 * bundled `.js` in the same `dist/main/` tree as `daemon.js`, and a responder's
 * machine is not assumed to have Node installed at all — that is the whole
 * reason `main.ts` runs the way it does, and `build/ai.landfalls.edge.plist`
 * launches the daemon with exactly this pair.
 *
 * ⚠️ PACKAGING TODO, NAMED RATHER THAN GUESSED: the interpreter passed here is
 * whatever the caller resolved — `process.execPath`, which under
 * `ELECTRON_RUN_AS_NODE=1` inside a packaged bundle IS
 * `…/Landfall Edge.app/Contents/MacOS/Landfall Edge`, and is plain `node` in a
 * source checkout. That is correct in both contexts this code runs in today. If
 * the app is ever re-launched through a wrapper (a login item shim, a relocated
 * helper), `process.execPath` stops being the thing a hook should invoke and the
 * installed command must be re-derived from the bundle path instead.
 */
export function claudeCodeHookCommand(input: HookCommandInput): string {
  return [
    'ELECTRON_RUN_AS_NODE=1',
    shellQuote(input.interpreter),
    shellQuote(input.bridgeScript),
    shellQuote(`--host=${input.host}`),
    shellQuote(`--socket=${input.socketPath}`),
    ...(input.role && input.role !== 'capture' ? [shellQuote(`--mode=${input.role}`)] : []),
  ].join(' ');
}

/** The matcher group, exactly as it lands on disk (before the journal stamps its
 * marker onto it). Exported so a test can assert the SHAPE rather than assert
 * that some key exists. */
export function claudeCodeHookEntry(command: string): JsonValue {
  return {
    matcher: CLAUDE_CODE_HOOK_MATCHER,
    hooks: [
      {
        type: 'command',
        command,
        timeout: CLAUDE_CODE_HOOK_TIMEOUT_SECONDS,
      },
    ],
  };
}

export interface InstallHooksInput {
  /** The target `.claude/settings.json`. Never derived inside this module from
   * `homedir()` or `cwd()` — a config writer that resolves its own target is one
   * a test cannot isolate, and this one writes to a file Landfall does not own. */
  settingsPath: string;
  bridgeScript: string;
  interpreter: string;
  socketPath: string;
  host?: string;
  /** The journal that will record — and therefore be able to reverse — this
   * write. Injected, because it is also the daemon's own journal: one file, one
   * answer to "what has Edge written?". */
  journal: ChangeJournal;
}

export type HookInstallAction =
  | typeof ACTION_WRITE
  | typeof ACTION_ALREADY_INSTALLED
  | typeof ACTION_CONFLICT;

/** One registration's own outcome. Reported per entry rather than folded away,
 * because "capture landed and the gate did not" is the one result a caller must
 * never read as success — see this file's header on write order. */
export interface InstalledHookEntry {
  role: HookRole;
  /** The host's event name this entry was registered under. */
  event: string;
  action: HookInstallAction;
  /** The literal command a human will find in their settings file. */
  command: string;
  changeId: string;
  detail?: string;
}

export interface InstallHooksResult {
  /** The aggregate, and it is deliberately PESSIMISTIC: any conflict makes the
   * whole attach a conflict, and `already-installed` requires BOTH entries to
   * have been there already. `json-merge.ts`'s ported vocabulary, so this reads
   * the same as the CLI's install report and as the uninstall report. */
  action: HookInstallAction;
  settingsPath: string;
  /** Both registrations, in write order (gate first). */
  entries: InstalledHookEntry[];
  detail?: string;
}

/** The capture entry out of a result, for a caller that wants the one command
 * the old single-entry API returned. Named rather than positional: `entries[0]`
 * is the GATE now, and a caller that assumed otherwise would log the wrong line. */
export function entryFor(result: InstallHooksResult, role: HookRole): InstalledHookEntry | undefined {
  return result.entries.find((entry) => entry.role === role);
}

/**
 * Register Edge's two hooks — the `PreToolUse` guardrail gate and the
 * `PostToolUse` capture hook — in one Claude Code settings file.
 *
 * Idempotent, non-destructive and journaled — all three inherited from
 * `ChangeJournal.writeRegistration` rather than re-implemented, which is what
 * keeps install and uninstall agreeing about what "our entry" means.
 *
 * ⚠️ THE GATE IS WRITTEN FIRST AND A FAILURE STOPS THE PASS. See this file's
 * header: of the two possible half-installs, only "capture without gate" reports
 * a protection that is not there, and this order plus this early return is what
 * makes that half unreachable.
 */
export function installClaudeCodeHooks(input: InstallHooksInput): InstallHooksResult {
  const host = input.host ?? 'claude-code';
  const entries: InstalledHookEntry[] = [];

  for (const registration of CLAUDE_CODE_REGISTRATIONS) {
    const command = claudeCodeHookCommand({
      interpreter: input.interpreter,
      bridgeScript: input.bridgeScript,
      host,
      socketPath: input.socketPath,
      role: registration.role,
    });

    const written = input.journal.writeRegistration({
      target: input.settingsPath,
      keyPath: [...registration.keyPath],
      // A list, not a value: this key holds a list the USER writes into too, so
      // the unit Edge owns is one element and every other element survives.
      shape: 'list',
      entry: claudeCodeHookEntry(command),
    });

    const action: HookInstallAction =
      written.outcome === 'written'
        ? ACTION_WRITE
        : written.outcome === 'already-present'
          ? ACTION_ALREADY_INSTALLED
          : ACTION_CONFLICT;

    entries.push({
      role: registration.role,
      event: registration.event,
      action,
      command,
      changeId: written.changeId,
      ...(written.detail ? { detail: written.detail } : {}),
    });

    // Stop on the first failure rather than pressing on. Writing capture after a
    // failed gate is precisely how a machine ends up instrumented and unguarded
    // while the panel says otherwise.
    if (action === ACTION_CONFLICT) break;
  }

  const conflicted = entries.find((entry) => entry.action === ACTION_CONFLICT);
  const action: HookInstallAction = conflicted
    ? ACTION_CONFLICT
    : entries.every((entry) => entry.action === ACTION_ALREADY_INSTALLED)
      ? ACTION_ALREADY_INSTALLED
      : ACTION_WRITE;

  return {
    action,
    settingsPath: input.settingsPath,
    entries,
    ...(conflicted?.detail ? { detail: conflicted.detail } : {}),
  };
}

/**
 * Is the guardrail GATE actually registered in this settings file, pointing at
 * THIS daemon (Landfall Edge T174; FR-037)?
 *
 * ⚠️ THIS EXISTS BECAUSE "A RULE SET IS CACHED" AND "SOMETHING WILL CONSULT IT
 * BEFORE A TOOL RUNS" ARE DIFFERENT FACTS, AND ONLY THE SECOND IS ENFORCEMENT.
 * `GuardrailRules.state()` answers the first and reported `active` on a machine
 * where no pre-execution hook existed at all. `status.guardrail.enforcement`
 * answers the second, and it is answered from the FILE the harness will actually
 * read — not from an in-memory flag an attach set, which a daemon restart
 * forgets and a hand-edited settings file falsifies.
 *
 * ⚠️ IT COMPARES AGAINST THE COMMAND {@link claudeCodeHookCommand} WOULD BUILD,
 * so "is this ours?" is answered by the same construction that writes it. An
 * entry pointing at a DIFFERENT socket (a stale hook from another workspace's
 * daemon) is correctly not ours: it will not reach this daemon, so it is not
 * this daemon's enforcement.
 *
 * Non-throwing. An unreadable or absent file answers `false` — the direction
 * that under-claims protection rather than over-claiming it.
 */
export function claudeCodeGateInstalled(input: {
  settingsPath: string;
  bridgeScript: string;
  interpreter: string;
  socketPath: string;
  host?: string;
}): boolean {
  const expected = claudeCodeHookCommand({
    interpreter: input.interpreter,
    bridgeScript: input.bridgeScript,
    host: input.host ?? 'claude-code',
    socketPath: input.socketPath,
    role: 'gate',
  });

  let raw: string;
  try {
    raw = readFileSync(input.settingsPath, 'utf8');
  } catch {
    return false;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return false;
  }

  const hooks = (parsed as { hooks?: unknown } | null)?.hooks;
  const groups = (hooks as Record<string, unknown> | undefined)?.[CLAUDE_CODE_GATE_EVENT];
  if (!Array.isArray(groups)) return false;

  return groups.some((group) => {
    const list = (group as { hooks?: unknown } | null)?.hooks;
    if (!Array.isArray(list)) return false;
    return list.some((entry) => (entry as { command?: unknown } | null)?.command === expected);
  });
}

export interface UninstallHooksResult {
  action: 'removed' | 'not-installed' | 'left-in-place';
  settingsPath: string;
  removed: number;
  detail?: string;
}

/**
 * Remove exactly the hook entries this module wrote into ONE settings file.
 *
 * ⚠️ IT REUSES THE UNINSTALLER'S OWN REVERSAL, NARROWED BY A FILTER, rather than
 * carrying a second removal path. `planReversal`/`applyReversal` already
 * implement the rules that matter and that are easy to get subtly wrong —
 * byte-equality against the journaled value, superseded values an OLDER Edge
 * wrote, a human-edited entry left in place and reported, and the empty-container
 * prune SC-010 measures. A bespoke "delete our element" here would re-earn all
 * four, and would drift from the uninstaller the first time one of them changed.
 *
 * The filter is what makes it a DETACH rather than an uninstall: only records for
 * this file and one of THIS module's key paths are considered, so an MCP
 * registration or another harness's hook — both in the same journal — is
 * untouched.
 *
 * ⚠️ IT MATCHES BOTH KEY PATHS, FROM THE SAME LIST INSTALL WRITES FROM. When
 * this module registered one event the filter named one constant; a detach that
 * kept naming only `hooks.PostToolUse` after the gate landed would leave a live
 * `PreToolUse` hook pointing at a daemon the investigator has just detached —
 * a hook that then fires on every tool call, finds no daemon, and (correctly)
 * allows, but is residue SC-010 would measure and the investigator never
 * consented to keeping.
 */
export function uninstallClaudeCodeHooks(input: {
  settingsPath: string;
  journal: ChangeJournal;
}): UninstallHooksResult {
  const { records } = input.journal.read();
  const ours = CLAUDE_CODE_REGISTRATIONS.map((registration) => registration.keyPath);
  const mine = records.filter(
    (record) =>
      record.target === input.settingsPath &&
      ours.some(
        (keyPath) =>
          record.keyPath.length === keyPath.length &&
          record.keyPath.every((segment, i) => segment === keyPath[i]),
      ),
  );
  if (mine.length === 0) {
    return { action: 'not-installed', settingsPath: input.settingsPath, removed: 0 };
  }

  const { files } = planReversal(mine);
  const plan = files.find((file) => file.target === input.settingsPath);
  if (!plan || plan.action === 'not-installed') {
    return { action: 'not-installed', settingsPath: input.settingsPath, removed: 0 };
  }
  if (plan.action === 'left-in-place') {
    // A human edited our entry, or the file cannot be parsed. Reported, never
    // rewritten — the one state whose whole meaning is "leave this alone".
    return {
      action: 'left-in-place',
      settingsPath: input.settingsPath,
      removed: 0,
      detail: 'this file holds a Landfall hook entry that was edited by hand; it was left in place',
    };
  }

  const applied = applyReversal(plan);
  return {
    action: applied.removed > 0 ? 'removed' : 'not-installed',
    settingsPath: input.settingsPath,
    removed: applied.removed,
    ...(applied.error ? { detail: applied.error } : {}),
  };
}
