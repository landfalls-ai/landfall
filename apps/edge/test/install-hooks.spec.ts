// install-hooks.spec.ts — the Default tier's real Claude Code hook
// registrations (`src/daemon/harness/install-hooks.ts`;
// FR-008/FR-033/FR-037/FR-044).
//
// ⚠️ THE SCHEMA IS ASSERTED WHOLE, NOT KEY-BY-KEY. This writes into a file
// Landfall does not own the schema of, and the failure mode that matters is not
// "the key is missing" — it is "the key is there and the shape is wrong", which
// a `toHaveProperty` assertion passes happily while the harness ignores the hook
// forever. The expected object below is the shape verified against a live Claude
// Code 2.1.246 `~/.claude/settings.json` (and independently against
// `external/landfall-cli`'s `matcherGroupRegistrations`), so a drift in either
// direction fails here rather than in somebody's incident.
//
// ⚠️ TWO ENTRIES, AND THE `PreToolUse` ONE IS THE POINT OF THIS FILE'S SECOND
// HALF. Before it existed, `guardrails/hook-gate.ts` and `main.ts`'s
// `onHookGate` were built, unit tested and called by NOTHING, while
// `harness/discover.ts` told the investigator that "guardrails at this tier
// really do block" and `status.guardrail` said `active`. The registration is
// what makes those two sentences true, so it is asserted as a registration —
// present in the file, under the event name Claude Code actually dispatches on —
// rather than as a function that returns a verdict nobody asked for.
//
// ⚠️ AND NOTHING HERE TOUCHES A REAL CONFIGURATION. Every path is under a fresh
// `mkdtemp`, including the change journal's — a test that wrote to the per-user
// journal or to a real `.claude/settings.json` would be this feature's own worst
// failure mode, performed on the developer running it.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isPreExecutionEvent } from '../src/daemon/capture/hooks';
import { ChangeJournal } from '../src/daemon/harness/change-journal';
import {
  CLAUDE_CODE_GATE_EVENT,
  CLAUDE_CODE_HOOK_EVENT,
  CLAUDE_CODE_HOOK_TIMEOUT_SECONDS,
  claudeCodeGateInstalled,
  claudeCodeHookCommand,
  claudeCodeSettingsPath,
  entryFor,
  installClaudeCodeHooks,
  shellQuote,
  uninstallClaudeCodeHooks,
} from '../src/daemon/harness/install-hooks';
import { MARKER_KEY } from '../src/uninstall/marker';

const INTERPRETER = '/Applications/Landfall Edge.app/Contents/MacOS/Landfall Edge';
const BRIDGE = '/Applications/Landfall Edge.app/Contents/Resources/app.asar/dist/main/hook-bridge.js';
const SOCKET = '/Users/someone/.local/state/landfall-edge/run/0123456789abcdef.sock';

describe('Default-tier hook installation (FR-008/FR-033/FR-037)', () => {
  let dir: string;
  let settingsPath: string;
  let journal: ChangeJournal;

  const install = () =>
    installClaudeCodeHooks({
      settingsPath,
      bridgeScript: BRIDGE,
      interpreter: INTERPRETER,
      socketPath: SOCKET,
      journal,
    });

  const settings = (): Record<string, unknown> =>
    JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;

  const gateProbe = () =>
    claudeCodeGateInstalled({
      settingsPath,
      bridgeScript: BRIDGE,
      interpreter: INTERPRETER,
      socketPath: SOCKET,
    });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'edge-install-hooks-'));
    settingsPath = join(dir, 'workspace', '.claude', 'settings.json');
    journal = new ChangeJournal({ path: join(dir, 'edge-changes.jsonl'), edgeVersion: '9.9.9-test' });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  // The command string — what a real harness will actually execute
  // -------------------------------------------------------------------------

  it('writes a command whose every path is shell-quoted, because the real one has spaces in it', () => {
    // Unquoted, `/Applications/Landfall Edge.app/…` is four arguments and the
    // hook silently never runs — a capture gap with no error anywhere.
    const command = claudeCodeHookCommand({
      interpreter: INTERPRETER,
      bridgeScript: BRIDGE,
      host: 'claude-code',
      socketPath: SOCKET,
    });
    expect(command).toBe(
      `ELECTRON_RUN_AS_NODE=1 ${shellQuote(INTERPRETER)} ${shellQuote(BRIDGE)} ` +
        `'--host=claude-code' '--socket=${SOCKET}'`,
    );
    // The interpreter is the Electron binary run as Node; a machine with no Node
    // installed is the case the whole daemon design exists for.
    expect(command.startsWith('ELECTRON_RUN_AS_NODE=1 ')).toBe(true);
    // The host is BAKED IN. Claude Code does not tell a hook which harness
    // invoked it, so a bridge that guessed would mis-normalize the first payload
    // two hosts happen to share.
    expect(command).toContain("'--host=claude-code'");
  });

  it('bakes `--mode=gate` into the gate command and leaves the capture command unchanged', () => {
    // ⚠️ THE CAPTURE COMMAND IS BYTE-IDENTICAL TO THE ONE AN OLDER EDGE WROTE.
    // `--mode=capture` is the bridge's default and is deliberately NOT written,
    // so an upgrade appends no second capture entry.
    const capture = claudeCodeHookCommand({
      interpreter: INTERPRETER,
      bridgeScript: BRIDGE,
      host: 'claude-code',
      socketPath: SOCKET,
      role: 'capture',
    });
    expect(capture).not.toContain('--mode');

    const gate = claudeCodeHookCommand({
      interpreter: INTERPRETER,
      bridgeScript: BRIDGE,
      host: 'claude-code',
      socketPath: SOCKET,
      role: 'gate',
    });
    expect(gate).toContain("'--mode=gate'");
    expect(gate).not.toBe(capture);
  });

  it("escapes a single quote in a path rather than ending the quoted string", () => {
    expect(shellQuote(`/Users/o'brien/Edge`)).toBe(`'/Users/o'\\''brien/Edge'`);
  });

  it('registers the gate under the event name the bridge dispatches on', () => {
    // Two declarations of one fact: the installer names the event it WRITES
    // under, `hooks/pre-events.ts` names the events the bridge DISPATCHES on. A
    // registration under a name the bridge does not recognize installs cleanly,
    // fires on every tool call, and decides nothing — which is exactly the
    // silent-no-op class this whole change removes.
    expect(isPreExecutionEvent('claude-code', CLAUDE_CODE_GATE_EVENT)).toBe(true);
  });

  // -------------------------------------------------------------------------
  // A fresh machine: no .claude/settings.json at all
  // -------------------------------------------------------------------------

  it('creates the file and its directory when nothing is there, in the REAL schema', () => {
    expect(existsSync(settingsPath)).toBe(false);

    const result = install();
    expect(result.action).toBe('write');
    const gate = entryFor(result, 'gate')!;
    const capture = entryFor(result, 'capture')!;

    const group = (command: string): Record<string, unknown> => ({
      matcher: '*',
      hooks: [{ type: 'command', command, timeout: CLAUDE_CODE_HOOK_TIMEOUT_SECONDS }],
      // FR-044: identifiable with no Landfall installed and no journal to
      // read. Verified tolerated by a live `claude doctor` on 2.1.246 —
      // it is an unknown key in a schema Landfall does not own, so its
      // acceptability is a measured fact rather than an assumption.
      [MARKER_KEY]: expect.stringMatching(/^lf1:edge:/) as unknown as string,
    });

    // The WHOLE document, asserted as one object. Each event holds a list of
    // matcher GROUPS, each holding a list of `{type:'command', command}` — not
    // the flatter `{command, args}` form `sc010-residue.spec.ts`'s deliberately
    // schematic fixtures use.
    expect(settings()).toEqual({
      hooks: {
        [CLAUDE_CODE_GATE_EVENT]: [group(gate.command)],
        [CLAUDE_CODE_HOOK_EVENT]: [group(capture.command)],
      },
    });
  });

  it('journals BOTH writes before and after each, so a crash between them is reversible', () => {
    const result = install();
    const { records } = journal.read();
    // Two registrations, each intent-then-confirm, gate first.
    expect(records.map((r) => r.phase)).toEqual(['intent', 'confirmed', 'intent', 'confirmed']);
    expect(records.map((r) => r.keyPath.join('.'))).toEqual([
      `hooks.${CLAUDE_CODE_GATE_EVENT}`,
      `hooks.${CLAUDE_CODE_GATE_EVENT}`,
      `hooks.${CLAUDE_CODE_HOOK_EVENT}`,
      `hooks.${CLAUDE_CODE_HOOK_EVENT}`,
    ]);
    expect(records.every((r) => r.target === settingsPath)).toBe(true);
    expect(records.every((r) => r.shape === 'list')).toBe(true);
    expect(records.slice(0, 2).every((r) => r.changeId === entryFor(result, 'gate')!.changeId)).toBe(true);
    // sha256 of a file that did not exist is null, and of the written file is a
    // real digest — the pair is what makes the reversal checkable.
    expect(records[0]!.sha256Before).toBeNull();
    expect((records[1] as { sha256After: string }).sha256After).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the GATE is written first, so no partial write can leave capture-without-a-guardrail', () => {
    // ⚠️ THE ORDER IS A SAFETY PROPERTY. Of the two half-installs a failure
    // between the writes could produce, only "capture on, gate missing" reports
    // a protection that is not there.
    const result = install();
    expect(result.entries.map((e) => e.role)).toEqual(['gate', 'capture']);
  });

  // -------------------------------------------------------------------------
  // Somebody else's configuration — the case that must never be clobbered
  // -------------------------------------------------------------------------

  it("APPENDS to a settings file that already holds the user's own hooks", () => {
    // `sc010-residue.spec.ts` asserts the uninstall direction of exactly this;
    // install has the same duty going the other way.
    mkdirSync(join(dir, 'workspace', '.claude'), { recursive: true });
    const theirs = {
      model: 'sonnet',
      hooks: {
        PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'notify-me' }] }],
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'audit-me' }] }],
        Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
      },
      permissions: { allow: ['Bash(git status)'] },
    };
    writeFileSync(settingsPath, `${JSON.stringify(theirs, null, 2)}\n`);

    const result = install();
    expect(result.action).toBe('write');

    const after = settings() as typeof theirs;
    // Their unrelated keys survive untouched — `json-merge.ts`'s rule that a
    // value read from disk is never narrowed into a typed shape.
    expect(after.model).toBe('sonnet');
    expect(after.permissions).toEqual({ allow: ['Bash(git status)'] });
    expect(after.hooks.Stop).toEqual(theirs.hooks.Stop);
    // Their hooks are still first under BOTH events, and ours are appended.
    expect(after.hooks.PostToolUse).toHaveLength(2);
    expect(after.hooks.PostToolUse[0]).toEqual(theirs.hooks.PostToolUse[0]);
    expect((after.hooks.PostToolUse[1] as { hooks: { command: string }[] }).hooks[0]!.command).toBe(
      entryFor(result, 'capture')!.command,
    );
    expect(after.hooks.PreToolUse).toHaveLength(2);
    expect(after.hooks.PreToolUse[0]).toEqual(theirs.hooks.PreToolUse[0]);
    expect((after.hooks.PreToolUse[1] as { hooks: { command: string }[] }).hooks[0]!.command).toBe(
      entryFor(result, 'gate')!.command,
    );
  });

  // -------------------------------------------------------------------------
  // Idempotence — an installer that appended on every run leaves a mess its own
  // uninstall then has to remove twice
  // -------------------------------------------------------------------------

  it('is a no-op the second time, byte for byte', () => {
    const first = install();
    const afterFirst = readFileSync(settingsPath, 'utf8');
    const journalAfterFirst = journal.read().records.length;

    const second = install();
    expect(second.action).toBe('already-installed');
    expect(second.entries.every((e) => e.action === 'already-installed')).toBe(true);
    // The marker's changeId is per-write, so the two calls produce different
    // tokens for an otherwise identical entry — `sameRegistration` compares with
    // the marker stripped, which is what makes this a no-op rather than a
    // duplicate.
    expect(entryFor(second, 'gate')!.changeId).not.toBe(entryFor(first, 'gate')!.changeId);
    expect(readFileSync(settingsPath, 'utf8')).toBe(afterFirst);
    // Nothing was journaled either: there is no change to reverse.
    expect(journal.read().records).toHaveLength(journalAfterFirst);
    const hooks = settings().hooks as Record<string, unknown[]>;
    expect(hooks[CLAUDE_CODE_HOOK_EVENT]).toHaveLength(1);
    expect(hooks[CLAUDE_CODE_GATE_EVENT]).toHaveLength(1);
  });

  // -------------------------------------------------------------------------
  // "Is the gate actually there?" — the probe `status.guardrail.enforcement`
  // answers from, and the reason it reads the FILE rather than a flag
  // -------------------------------------------------------------------------

  describe('claudeCodeGateInstalled (T174 — enforcement is measured, not assumed)', () => {
    it('is false before an attach and true after one', () => {
      expect(gateProbe()).toBe(false);
      install();
      expect(gateProbe()).toBe(true);
    });

    it('goes false again the moment the investigator deletes the entry by hand', () => {
      // ⚠️ NOT HYPOTHETICAL — `hook-gate.ts`'s limit (b) says in the product's
      // own copy that this hook is a line in a file the investigator owns and
      // can remove. An in-memory "we attached once" flag would keep reporting
      // `blocking` forever after this.
      install();
      const doc = settings() as { hooks: Record<string, unknown[]> };
      delete doc.hooks[CLAUDE_CODE_GATE_EVENT];
      writeFileSync(settingsPath, `${JSON.stringify(doc, null, 2)}\n`);
      expect(gateProbe()).toBe(false);
    });

    it("does not count another daemon's hook as this daemon's enforcement", () => {
      install();
      // Same file, same event, a hook pointing at a DIFFERENT socket: it will
      // never reach this daemon, so it is not this daemon's guardrail.
      expect(
        claudeCodeGateInstalled({
          settingsPath,
          bridgeScript: BRIDGE,
          interpreter: INTERPRETER,
          socketPath: '/Users/someone/.local/state/landfall-edge/run/ffffffffffffffff.sock',
        }),
      ).toBe(false);
    });

    it('answers false — never throws — on a settings file that is not JSON', () => {
      mkdirSync(join(dir, 'workspace', '.claude'), { recursive: true });
      writeFileSync(settingsPath, '{{{ not json');
      expect(gateProbe()).toBe(false);
    });

    it('is not fooled by a PostToolUse-only installation', () => {
      // The exact state this whole change fixes: capture registered, no
      // pre-execution hook, and something upstream reporting "guardrails
      // active".
      mkdirSync(join(dir, 'workspace', '.claude'), { recursive: true });
      const captureOnly = {
        hooks: {
          [CLAUDE_CODE_HOOK_EVENT]: [
            {
              matcher: '*',
              hooks: [
                {
                  type: 'command',
                  command: claudeCodeHookCommand({
                    interpreter: INTERPRETER,
                    bridgeScript: BRIDGE,
                    host: 'claude-code',
                    socketPath: SOCKET,
                  }),
                },
              ],
            },
          ],
        },
      };
      writeFileSync(settingsPath, `${JSON.stringify(captureOnly, null, 2)}\n`);
      expect(gateProbe()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // The reverse
  // -------------------------------------------------------------------------

  it('detaches by removing BOTH of its entries and pruning what it emptied', () => {
    install();
    const removal = uninstallClaudeCodeHooks({ settingsPath, journal });
    expect(removal.action).toBe('removed');
    // ⚠️ TWO, NOT ONE. A detach that still filtered the journal by
    // `hooks.PostToolUse` alone would leave a live `PreToolUse` hook behind,
    // pointing at a daemon the investigator has just detached from.
    expect(removal.removed).toBe(2);
    // `"hooks": {}` left behind is a byte delta Landfall caused — the thing
    // SC-010 measures.
    expect(settings()).toEqual({});
    expect(gateProbe()).toBe(false);
  });

  it('detaching leaves every hook it did not write, under both events', () => {
    mkdirSync(join(dir, 'workspace', '.claude'), { recursive: true });
    const theirs = {
      hooks: {
        PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'notify-me' }] }],
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'audit-me' }] }],
      },
    };
    writeFileSync(settingsPath, `${JSON.stringify(theirs, null, 2)}\n`);
    install();

    expect(uninstallClaudeCodeHooks({ settingsPath, journal }).removed).toBe(2);
    expect(settings()).toEqual(theirs);
  });

  it('reports not-installed rather than failing when there is nothing of ours to remove', () => {
    expect(uninstallClaudeCodeHooks({ settingsPath, journal })).toEqual({
      action: 'not-installed',
      settingsPath,
      removed: 0,
    });
  });

  it('derives the PROJECT settings path, never the user-level one', () => {
    // A hook in `~/.claude/settings.json` fires in every unrelated repository
    // that person opens for the rest of the day; the daemon is per-workspace,
    // so its capture hook is too.
    expect(claudeCodeSettingsPath('/tmp/some/workspace')).toBe(
      '/tmp/some/workspace/.claude/settings.json',
    );
  });
});
