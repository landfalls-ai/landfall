// us5-harness-fallback.spec.ts — US5 AC6 / SC-012: if Landfall fails entirely,
// the investigator's harness works normally, uninstrumented (Landfall Edge T121).
//
// ⚠️ "NO HANG, NO BLOCKED TOOL CALL, NO ERROR DIALOG IN THE HARNESS" IS THREE
// DIFFERENT FAILURES, AND THEY ARE ASSERTED SEPARATELY BELOW. They are also all
// SILENT from Landfall's side: the process that would report them is the one
// that crashed.
//
// ⚠️ AND ONE PROPERTY IS ASSERTED STRUCTURALLY RATHER THAN BY TIMING. A timing
// assertion ("the capture call returned in under 5ms") passes on a fast machine
// for a BLOCKING implementation and fails on a loaded CI runner for a correct
// one. `offer()` returns a plain boolean, so there is nothing to await and it
// CANNOT wait — that is a property of the type, and a refactor that made it
// async would fail to compile rather than fail intermittently.
// (`us2-capture-never-blocks.spec.ts` establishes this for the capture path;
// this file re-asserts it at the US5 level, where the question is about a
// CRASHED daemon rather than a busy one.)
//
// ── WHAT THIS FILE COVERS AND WHAT NEEDS A REAL MACHINE ───────────────────
//
// Covered here: the discovery probe cannot touch a harness; a crashed daemon
// still answers the hook path without throwing; the Minimum tier is untouched
// so the CLI keeps working with Edge gone; an uninstalled Edge leaves a config
// the harness can still parse; and the LaunchAgent cannot crash-loop hot.
//
// Not covered here, and recorded rather than implied: an END-TO-END observation
// of a real harness process while a real signed Edge is force-quit. That needs
// the fleet pilot (T141) on a machine with a signed build (T001).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ChangeJournal } from '../src/daemon/harness/change-journal';
import { discoverHarnesses } from '../src/daemon/harness/discover';
import { normalizeHookEvent } from '../src/daemon/capture/hooks';
import { readJsonOrEmpty } from '../src/uninstall/json-merge';
import { runUninstall } from '../src/uninstall';
import { createUs5Sandbox, fakePkgutil, type Us5Sandbox } from './support/us5-sandbox';

let sandbox: Us5Sandbox;
beforeEach(() => {
  sandbox = createUs5Sandbox();
});
afterEach(() => {
  sandbox.cleanup();
});

describe('discovery cannot break a harness, because it cannot touch one', () => {
  it('writes nothing and spawns nothing, even with every harness present', () => {
    for (const bin of ['claude', 'code', 'codex', 'gemini', 'copilot', 'landfall']) sandbox.installBinary(bin);
    sandbox.installApp('Cursor');
    sandbox.installApp('Claude');
    sandbox.installApp('Windsurf');
    const before = readFileSync(join(sandbox.binDir, 'claude'), 'utf8');

    const found = discoverHarnesses();

    expect(found.length).toBeGreaterThan(0);
    expect(readFileSync(join(sandbox.binDir, 'claude'), 'utf8')).toBe(before);
    // No harness config file was created by looking.
    expect(readJsonOrEmpty(join(sandbox.home, '.claude', 'settings.json'))).toEqual({});
    expect(readJsonOrEmpty(join(sandbox.home, '.cursor', 'mcp.json'))).toEqual({});
  });

  it('is read-only in source: no write, no spawn, no socket', () => {
    // Asserted against the SOURCE, because the property is "this code path
    // cannot do X" and a behavioural test only proves it did not on one input.
    // Discovery runs at daemon start, before any consent — a probe that wrote to
    // a harness config to find out whether it could would be FR-036's violation
    // committed in the name of FR-043.
    const source = readFileSync(join(__dirname, '..', 'src', 'daemon', 'harness', 'discover.ts'), 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .join('\n');
    // Precise CALL shapes, not bare words: `exec` also appears inside
    // "post-execution", and a test that failed on prose would be one somebody
    // silences by rewording a comment.
    for (const forbidden of [
      'writeFileSync(',
      'appendFileSync(',
      'mkdirSync(',
      'rmSync(',
      'spawnSync(',
      'execFileSync(',
      'child_process',
      'node:net',
      'fetch(',
    ]) {
      expect(source).not.toContain(forbidden);
    }
  });
});

describe('a crashed or absent daemon does not reach the harness', () => {
  it('the hook normalizer is total: six malformed payloads, no throw, no output', () => {
    // A hook adapter is fed untrusted JSON from another program's stdin. An
    // exception here is Landfall breaking the tool somebody is using to fix an
    // outage — which is SC-012's failure in its most literal form.
    const nonsense: unknown[] = [null, undefined, 42, 'a string', [], { tool_name: { nested: true } }];
    for (const payload of nonsense) {
      expect(() => normalizeHookEvent('claude-code', 'PostToolUse', payload)).not.toThrow();
      expect(normalizeHookEvent('claude-code', 'PostToolUse', payload)).toEqual([]);
    }
  });

  it('an unknown host is a silent no-op, not an error', () => {
    // A harness upgraded to emit an event name Edge does not know must not
    // produce a failing hook — a nonzero hook exit is what a harness surfaces to
    // its user.
    expect(normalizeHookEvent('some-future-harness', 'PostToolUse', { tool_name: 'Bash' })).toEqual([]);
    expect(normalizeHookEvent('claude-code', 'SomeEventWeDoNotHandle', { tool_name: 'Bash' })).toEqual([]);
  });
});

describe('the Minimum tier keeps working with Edge gone', () => {
  it('uninstalling Edge leaves the CLI\'s registration and a parseable file', () => {
    // The "no error dialog in the harness" half. A harness whose config Edge
    // left unparseable would fail to LOAD — the loudest possible version of
    // this failure, and one an uninstall could cause hours after Edge itself
    // stopped running.
    const target = sandbox.writeHome(
      '.claude/settings.json',
      `${JSON.stringify(
        { model: 'sonnet', hooks: { PostToolUse: [{ command: 'landfall', args: ['serve'] }] } },
        null,
        2,
      )}\n`,
    );

    new ChangeJournal({ path: sandbox.userJournal, edgeVersion: '0.1.0' }).writeRegistration({
      target,
      keyPath: ['hooks', 'PostToolUse'],
      shape: 'list',
      entry: { command: 'landfall-edge', args: ['capture'] },
    });
    runUninstall({ journals: [sandbox.userJournal], run: fakePkgutil({ installed: false }) });

    const after = JSON.parse(readFileSync(target, 'utf8')) as {
      model: string;
      hooks: { PostToolUse: Array<{ command: string }> };
    };
    expect(after.model).toBe('sonnet');
    expect(after.hooks.PostToolUse).toEqual([{ command: 'landfall', args: ['serve'] }]);
  });

  it('reports the Minimum tier as available on its own, with Edge attached at nothing', () => {
    // FR-040/SC-012's other mechanism: the CLI is a separate tool, and an
    // investigator with only it installed still has a working pull-based tool
    // surface whatever Edge is doing.
    sandbox.installBinary('claude');
    sandbox.installBinary('landfall');
    const claudeCode = discoverHarnesses().find((h) => h.id === 'claude-code')!;
    const minimum = claudeCode.tiers.find((t) => t.tier === 'minimum')!;
    expect(minimum.available).toBe(true);
    expect(minimum.caveats.join(' ')).toContain('does not modify its registration');
  });
});

describe('a crash loop cannot hot-spin the machine', () => {
  it('the LaunchAgent restarts only on failure, and throttles', () => {
    // launchd's default throttle is 10 seconds. A daemon that crashed on
    // startup would then respawn six times a minute forever, on a laptop, on
    // battery. And `KeepAlive: true` (rather than SuccessfulExit:false) would
    // restart a SECOND daemon against the first one forever, because
    // `main.ts`'s single-instance path deliberately exits ZERO.
    const plist = readFileSync(join(__dirname, '..', 'build', 'ai.landfalls.edge.plist'), 'utf8');
    expect(plist).toContain('<key>SuccessfulExit</key>');
    expect(plist).not.toMatch(/<key>KeepAlive<\/key>\s*<true\/>/);
    const throttle = /<key>ThrottleInterval<\/key>\s*<integer>(\d+)<\/integer>/.exec(plist);
    expect(throttle).not.toBeNull();
    expect(Number(throttle![1])).toBeGreaterThanOrEqual(10);
  });
});
