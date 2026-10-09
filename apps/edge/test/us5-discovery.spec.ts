// us5-discovery.spec.ts — FR-043 / US5 AS2 (Landfall Edge T129).
//
// ⚠️ THE PROPERTY UNDER TEST IS "AT WHAT FIDELITY", NOT "IS IT INSTALLED".
// Detection is the easy half and the half a bug in would be obvious. The half
// that fails silently is fidelity: a discovery that reported "Full" for every
// harness with an ACP adapter would tell an investigator they will get automatic
// capture and mid-turn interruption from a harness that advertises neither —
// and they would find out during an incident, by not being interrupted.
//
// T002 probed all five adapters LIVE and the answer is NOT uniform:
// `embeddedContext` is false on Cursor, and steering is true on Claude and Codex
// only. Those measurements are what this file asserts are actually reaching the
// investigator.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ACP_CAPABILITIES,
  discoverHarnesses,
  HARNESSES,
  hookHostsCovered,
  isOnPath,
  TIERS,
} from '../src/daemon/harness/discover';
import { CAPTURE_HOSTS } from '../src/daemon/capture/classify';
import { createUs5Sandbox, type Us5Sandbox } from './support/us5-sandbox';

let sandbox: Us5Sandbox;
beforeEach(() => {
  sandbox = createUs5Sandbox();
});
afterEach(() => {
  sandbox.cleanup();
});

const find = (id: string) => discoverHarnesses().find((h) => h.id === id)!;

describe('the probes re-read the environment per call (the ported seam)', () => {
  it('honours PATH changes between calls, rather than caching at import', () => {
    expect(isOnPath('claude')).toBe(false);
    sandbox.installBinary('claude');
    expect(isOnPath('claude')).toBe(true);
  });

  it('honours a launchd-style PATH — this is exactly what discovery used to get wrong', () => {
    // The bug `resolveLoginShellPath` exists to fix, reproduced directly:
    // `isOnPath` is not wrong to read `process.env.PATH` — it is wrong ONLY
    // when that PATH is launchd's bare one instead of the user's real one.
    const original = process.env.PATH;
    process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
    try {
      expect(isOnPath('claude')).toBe(false);
      sandbox.installBinary('claude');
      // Still false: the binary is on the SANDBOX's PATH addition, not on
      // launchd's bare one — the exact shape of the real bug.
      expect(isOnPath('claude')).toBe(false);
    } finally {
      process.env.PATH = original;
    }
  });

  it('honours LANDFALL_TEST_APP_ROOT in place of /Applications', () => {
    // `/Applications` is a fixed OS location with no per-user variable of its
    // own. Without this seam the SC-010 harness could not run against a
    // sandboxed root at all — which is what `platform.go:80-91` records.
    expect(find('cursor').installed).toBe(false);
    sandbox.installApp('Cursor');
    expect(find('cursor').installed).toBe(true);
  });

  it('sees a harness installed while the daemon is already running', () => {
    // The daemon starts at login and runs for weeks. A list captured at
    // construction would tell an investigator who installed Cursor this morning
    // that they have no harnesses.
    expect(find('codex').installed).toBe(false);
    sandbox.installBinary('codex');
    expect(find('codex').installed).toBe(true);
  });
});

describe('the fidelity reported is the fidelity T002 MEASURED', () => {
  it('carries the probed adapter pin, so a measurement is distinguishable from an assumption', () => {
    expect(ACP_CAPABILITIES['cursor']!.probedPin).toBe('2026.08.11');
    expect(ACP_CAPABILITIES['claude-code']!.probedPin).toBe('0.70.0');
  });

  it('Cursor attaches at Full and is told, plainly, that updates cannot reach its turn', () => {
    // T002's load-bearing negative result: embeddedContext is FALSE on Cursor.
    // Silence here reads as reassurance.
    sandbox.installApp('Cursor');
    const full = find('cursor').tiers.find((t) => t.tier === 'full')!;
    expect(full.available).toBe(true);
    expect(full.caveats.join(' ')).toContain('does not accept embedded context');
    expect(full.caveats.join(' ')).toContain('available-on-read');
  });

  it('says which harnesses cannot be interrupted mid-turn — 3 of the 5 adapters', () => {
    for (const id of ['cursor', 'gemini-cli', 'copilot']) {
      expect(ACP_CAPABILITIES[id]!.steering).toBe(false);
    }
    for (const id of ['claude-code', 'codex']) {
      expect(ACP_CAPABILITIES[id]!.steering).toBe(true);
    }

    sandbox.installBinary('gemini');
    const full = find('gemini-cli').tiers.find((t) => t.tier === 'full')!;
    expect(full.caveats.join(' ')).toContain('does not support steering');
  });

  it('states the Full tier\'s real cost — the harness\'s own interface — on every harness', () => {
    // FR-033's named clause. It is the cost investigators discover LAST, so it
    // is stated on every Full option unconditionally rather than only where a
    // capability is missing.
    sandbox.installBinary('claude');
    sandbox.installBinary('npx'); // the Full tier's npx precondition (T010)
    const full = find('claude-code').tiers.find((t) => t.tier === 'full')!;
    expect(full.available).toBe(true);
    expect(full.caveats[0]).toContain("Landfall's interface rather than Claude Code's own");
  });
});

describe('a tier that is unavailable says WHY', () => {
  it('distinguishes "not installed" from "this harness has no hook at all"', () => {
    // Hiding the difference turns a fixable state into "Landfall does not
    // support this".
    sandbox.installBinary('code');
    const vscode = find('vscode');
    expect(vscode.installed).toBe(true);
    const def = vscode.tiers.find((t) => t.tier === 'default')!;
    expect(def.available).toBe(false);
    expect(def.reason).toContain('no post-execution hook');

    const cursorDefault = find('cursor').tiers.find((t) => t.tier === 'default')!;
    expect(cursorDefault.reason).toContain('not installed');
  });

  it('reports Codex\'s feature flag as the reason, not as "unsupported"', () => {
    // ⚠️ THE SILENT-ZERO CASE. T003 measured it: Codex ships PostToolUse
    // carrying the tool result, but the entire hook subsystem is gated behind
    // `codex_hooks = true`. Registering into a file the host is configured to
    // ignore succeeds, journals cleanly, and captures nothing — forever. A
    // discovery that did not say so would be reporting a fidelity the machine
    // cannot deliver.
    sandbox.installBinary('codex');
    sandbox.writeHome('.codex/config.toml', 'model = "o3"\n');

    const off = find('codex').tiers.find((t) => t.tier === 'default')!;
    expect(off.available).toBe(false);
    expect(off.reason).toContain('codex_hooks');
    expect(off.caveats.join(' ')).toContain('Landfall does not set it for you');

    sandbox.writeHome('.codex/config.toml', 'codex_hooks = true\n');
    expect(find('codex').tiers.find((t) => t.tier === 'default')!.available).toBe(true);
  });

  it('a commented-out flag does not count as set', () => {
    sandbox.installBinary('codex');
    sandbox.writeHome('.codex/config.toml', '# codex_hooks = true\n');
    expect(find('codex').tiers.find((t) => t.tier === 'default')!.available).toBe(false);
  });

  it('the Minimum tier needs the CLI on PATH, and says so with the install command', () => {
    sandbox.installBinary('claude');
    const withoutCli = find('claude-code').tiers.find((t) => t.tier === 'minimum')!;
    expect(withoutCli.available).toBe(false);
    expect(withoutCli.reason).toContain('brew install');

    sandbox.installBinary('landfall');
    expect(find('claude-code').tiers.find((t) => t.tier === 'minimum')!.available).toBe(true);
  });

  it('the Full tier of an npx-launched adapter needs npx on PATH, and says so (T010)', () => {
    sandbox.installBinary('claude');
    const withoutNpx = find('claude-code').tiers.find((t) => t.tier === 'full')!;
    expect(withoutNpx.available).toBe(false);
    expect(withoutNpx.reason).toContain('npx');

    sandbox.installBinary('npx');
    expect(find('claude-code').tiers.find((t) => t.tier === 'full')!.available).toBe(true);
  });

  it('a build that carries the adapter needs neither Node nor npx (T083)', () => {
    sandbox.installBinary('claude');
    const entry = join(sandbox.resourcesRoot, 'adapters', 'node_modules', '@agentclientprotocol', 'claude-agent-acp', 'dist', 'index.js');
    mkdirSync(join(entry, '..'), { recursive: true });
    writeFileSync(entry, '// adapter\n');
    const full = find('claude-code').tiers.find((t) => t.tier === 'full')!;
    expect(full.available).toBe(true);
    expect(full.reason).toBeUndefined();
  });

  it('a natively-launched adapter does not need npx (T010)', () => {
    sandbox.installApp('Cursor');
    expect(find('cursor').tiers.find((t) => t.tier === 'full')!.available).toBe(true);
  });

  it('a Full-tier-only harness has no Minimum tier, and the reason names the CLI registry', () => {
    // Gemini CLI and Copilot are not in `landfall-cli`'s six-harness registry.
    // Collapsing the three tiers into one fidelity number would be wrong here.
    sandbox.installBinary('copilot');
    sandbox.installBinary('landfall');
    const minimum = find('copilot').tiers.find((t) => t.tier === 'minimum')!;
    expect(minimum.available).toBe(false);
    expect(minimum.reason).toContain('does not register');
  });
});

describe('bestTier', () => {
  it('resolves highest-first and matches an available tier', () => {
    sandbox.installBinary('claude');
    sandbox.installBinary('npx'); // the Full tier's npx precondition (T010)
    sandbox.installBinary('landfall');
    const claudeCode = find('claude-code');
    expect(claudeCode.bestTier).toBe('full');
    expect(TIERS[0]).toBe('full');
  });

  it('is undefined — never a default — when nothing is available', () => {
    // A default here would be a claim about a machine nothing was found on.
    expect(find('claude-code').bestTier).toBeUndefined();
  });

  it('falls to Minimum when the harness has no adapter and no hook', () => {
    sandbox.installBinary('code');
    sandbox.installBinary('landfall');
    expect(find('vscode').bestTier).toBe('minimum');
  });
});

describe('the registry cannot silently lose a capture host', () => {
  it('every host with a capture adapter has a descriptor here', () => {
    // T069's trap in a new place: a host added to CAPTURE_HOSTS without a
    // descriptor would be undiscoverable — capture would work if somebody
    // attached it and nobody could find out it was possible.
    expect([...hookHostsCovered()].sort()).toEqual([...CAPTURE_HOSTS].sort());
  });

  it('every ACP capability entry names a harness in the registry', () => {
    for (const id of Object.keys(ACP_CAPABILITIES)) {
      expect(HARNESSES.some((h) => h.id === id)).toBe(true);
    }
  });

  it('matches research.md R2\'s recorded matrix rather than a second copy of it', () => {
    // The matrix is a measurement, and a measurement that lives in two places
    // drifts. This asserts the code agrees with the record.
    const research = readFileSync(
      join(__dirname, '..', '..', '..', 'specs', '20260831-105509-landfall-edge', 'research.md'),
      'utf8',
    );
    // R2's table is the record. Each row is `| <adapter> | <pin> |
    // <embeddedContext> | <steering> | <loadSession> |`, and the assertions
    // below read the two rows whose values this feature branches on.
    const row = (needle: string): string =>
      research.split('\n').find((line) => line.startsWith('|') && line.includes(needle)) ?? '';

    const cursor = row('cursor-agent acp');
    expect(cursor).toContain('2026.08.11');
    expect(cursor).toContain('**FALSE**');
    expect(ACP_CAPABILITIES['cursor']!.embeddedContext).toBe(false);

    // Steering: Claude and Codex carry `**true**`; Gemini, Copilot and Cursor
    // carry `absent`.
    for (const [needle, id] of [
      ['claude-agent-acp', 'claude-code'],
      ['codex-acp', 'codex'],
    ] as const) {
      expect(row(needle).split('|')[4]!.trim()).toBe('**true**');
      expect(ACP_CAPABILITIES[id]!.steering).toBe(true);
    }
    for (const [needle, id] of [
      ['gemini-cli --acp', 'gemini-cli'],
      ['copilot --acp', 'copilot'],
      ['cursor-agent acp', 'cursor'],
    ] as const) {
      expect(row(needle).split('|')[4]!.trim()).toBe('absent');
      expect(ACP_CAPABILITIES[id]!.steering).toBe(false);
    }

    expect(Object.values(ACP_CAPABILITIES).every((c) => c.loadSession)).toBe(true);
  });
});
