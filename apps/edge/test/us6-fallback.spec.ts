// us6-fallback.spec.ts — US6 AS6 / FR-040: attachment failing for ANY reason
// lands the investigator in a WORKING lower-fidelity mode, never blocked
// (Landfall Edge T147/T150/T151/T170; `data-model.md` §4).
//
// ⚠️ THE ASSERTION `data-model.md` §4 ASKS FOR IN ONE SENTENCE: *"A session that
// cannot reach `degraded` is a session that can block an investigator."* So
// `degraded` being REACHABLE is tested directly, not implied by a transition
// table — an unreachable state passes every test that never tries to reach it.
//
// ⚠️ AND `detached` IS A WORKING STATE FOR THE INVESTIGATOR (SC-012). Their
// harness is untouched and Landfall is simply not instrumenting it. Every
// message on this path has to say that, or an investigator reads "Landfall is
// down" as "my tooling is down" and stops working — which is the worst outcome
// this product can produce.
import {
  ACP_CAPABILITIES,
  discoverHarnesses,
} from '../src/daemon/harness/discover';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  ADAPTER_PINS,
  ADAPTER_SCOPE,
  bundledAdapterEntry,
  isPermittedPackage,
  launchFor,
  pinFor,
  resolveOnPath,
} from '../src/daemon/acp/adapters';
import { adapterEnv } from '../src/daemon/acp/connect';
import {
  AttachStateMachine,
  TIER_LADDER,
  degradeFrom,
  describeAttachStatus,
  nextTierDown,
} from '../src/daemon/acp/degrade';
import {
  NO_ADAPTER_CAPABILITIES,
  capabilitiesTowardEditor,
  readAdapterCapabilities,
} from '../src/daemon/acp/capabilities';
import { wireHarness } from './support/acp-harness';

describe('T170 — the attach state machine, and `degraded` is REACHABLE', () => {
  it('walks attaching → attached → degraded → detached', () => {
    const machine = new AttachStateMachine();
    expect(machine.current.state).toBe('detached');

    expect(machine.attaching('full', 'claude-code').state).toBe('attaching');

    const attached = machine.attached({
      ...NO_ADAPTER_CAPABILITIES,
      embeddedContext: true,
      steering: true,
      loadSession: true,
      harnessId: 'claude-code',
      adapterVersion: '0.70.0',
    });
    expect(attached.state).toBe('attached');
    expect(attached.tier).toBe('full');

    const degraded = machine.degrade('the adapter subprocess exited');
    expect(degraded.state).toBe('degraded');
    expect(degraded.tier).toBe('default');
    expect(degraded.reason).toContain('adapter subprocess exited');

    // And it keeps going down rather than getting stuck one rung from the
    // bottom — FR-040 is about landing somewhere that WORKS, not about landing
    // one step lower.
    expect(machine.degrade('the hook could not be registered').tier).toBe('minimum');
    expect(machine.degrade('the landfall CLI is not installed').state).toBe('detached');
  });

  it('is MONOTONE DOWNWARD — there is no promote', () => {
    // A machine that could promote itself would restore a tier whose failure
    // nobody diagnosed, mid-incident. Raising a tier means re-attaching, which
    // re-reads the adapter's capabilities.
    const machine = new AttachStateMachine();
    const methods = Object.getOwnPropertyNames(AttachStateMachine.prototype);
    expect(methods).not.toContain('promote');
    expect(methods).not.toContain('upgrade');
    expect(methods).not.toContain('escalate');
    expect(machine).toBeDefined();
  });

  it('degrades in ladder order and bottoms out at `detached`', () => {
    expect(TIER_LADDER).toEqual(['full', 'default', 'minimum', 'detached']);
    expect(degradeFrom('full')).toBe('default');
    expect(degradeFrom('default')).toBe('minimum');
    expect(degradeFrom('minimum')).toBe('detached');
    expect(nextTierDown('detached')).toBeUndefined();
    expect(degradeFrom('detached')).toBe('detached');
  });

  it('says the harness keeps working, in every message on the fallback path', () => {
    // ⚠️ SC-012 IN THE COPY, NOT ONLY IN THE BEHAVIOUR. This is the sentence an
    // investigator reads at the moment they are deciding whether Landfall broke
    // their tooling.
    const machine = new AttachStateMachine();
    machine.attaching('full', 'claude-code');
    machine.attached({ ...NO_ADAPTER_CAPABILITIES, harnessId: 'claude-code' });
    expect(describeAttachStatus(machine.degrade('adapter crashed'))).toContain('Your harness keeps working');
    machine.degrade('no hook');
    expect(describeAttachStatus(machine.degrade('no CLI'))).toContain('Your harness works normally');
  });

  it('an adapter that advertises NOTHING still attaches at Full — and says what it cannot do', () => {
    // ⚠️ CORRECT, AND `discover.ts` RECORDS THE SAME MEASUREMENT: a Full attach
    // to Cursor is genuinely AVAILABLE and genuinely cannot deliver inbound
    // context. The TIER is about the mechanism (Edge is in the ACP path, so
    // capture is complete and `session/request_permission` reaches the PDP); the
    // CAPABILITIES are about what that mechanism can carry. Demoting the tier
    // for a missing prompt capability would take away the guardrail and the
    // capture too.
    const machine = new AttachStateMachine();
    machine.attaching('full', 'cursor');
    const status = machine.attached({
      ...NO_ADAPTER_CAPABILITIES,
      harnessId: 'cursor',
      adapterVersion: '2026.08.11',
    });
    expect(status.state).toBe('attached');
    expect(status.tier).toBe('full');
    expect(status.reason).toContain("room updates cannot reach your agent's turn");
    expect(status.reason).toContain('urgent updates cannot interrupt a running turn');
  });
});

describe('T151 — the three load-bearing capability fields are READ, not assumed', () => {
  it('records embeddedContext, steering and loadSession off a real initialize response', async () => {
    const harness = wireHarness({});
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const recorded = harness.proxy.adapterCapabilities;
    expect(recorded.embeddedContext).toBe(true);
    expect(recorded.steering).toBe(true);
    expect(recorded.loadSession).toBe(true);
    // ⚠️ AND THE PIN IS ON THE RECORD, so an attach failure names the ADAPTER
    // rather than the harness — "codex adapter 1.7.0 failed to start" is
    // actionable; "Codex failed to start" sends somebody to debug their harness.
    expect(recorded.harnessId).toBe('claude-code');
    expect(recorded.adapterVersion).toBe('0.70.0');
    harness.destroy();
  });

  it('defaults every capability to FALSE on a malformed or absent response', () => {
    // An unmeasured capability is an ABSENT one. `downgrade.ts` records why:
    // Correction 2's rule is that an underscore request sent to a peer that
    // never advertised it answers -32601 and BREAKS THE TURN — so optimism does
    // not cost a missed notification, it costs the investigator's running turn.
    for (const response of [
      { protocolVersion: 1 },
      { protocolVersion: 1, agentCapabilities: {} },
      { protocolVersion: 1, agentCapabilities: { promptCapabilities: {} }, _meta: null },
      { protocolVersion: 1, _meta: { steering: 'yes' } },
      { protocolVersion: 1, agentCapabilities: { loadSession: 'true' } },
    ] as never[]) {
      const recorded = readAdapterCapabilities(response, { harnessId: 'x', adapterVersion: 'y' });
      expect(recorded.embeddedContext).toBe(false);
      expect(recorded.steering).toBe(false);
      expect(recorded.loadSession).toBe(false);
    }
  });

  it('forwards the ADAPTER\'S capabilities toward the editor and invents none', async () => {
    // §1: `agentCapabilities` is not invented, it is the adapter's own,
    // forwarded. An editor that believed a capability Edge cannot carry would
    // call a method that dies in the middle of a turn.
    const advertised = { loadSession: true, promptCapabilities: { embeddedContext: true, image: true } };
    expect(capabilitiesTowardEditor(advertised)).toEqual(advertised);

    const harness = wireHarness({});
    const response = await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    expect(response.agentCapabilities).toEqual(
      harness.proxy.adapterCapabilities.advertised,
    );
    harness.destroy();
  });

  it('advertises the DRAFT subagent-transcript capability toward the adapter (§1)', async () => {
    const harness = wireHarness({});
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const sent = harness.adapter.observed.initialize.at(-1)!;
    const meta = sent.clientCapabilities?._meta as Record<string, unknown>;
    expect(meta['subagent-transcript']).toBe(true);
    // Bilateral: the fake adapter reciprocates only when the client asked, which
    // is what makes the negotiation real rather than a constant.
    expect(harness.proxy.subagentTranscriptsNegotiated).toBe(true);
    harness.destroy();
  });
});

describe('T150 — adapters are PINNED, never latest-always, and never vendored', () => {
  it('every pinned package comes from the ACP org', () => {
    // A4 and Principle I. The docs site still links the ARCHIVED
    // `zed-industries/codex-acp`; a pin naming that scope would install an
    // abandoned adapter that initializes correctly and then diverges silently
    // from the harness it fronts.
    for (const pin of ADAPTER_PINS) {
      expect(isPermittedPackage(pin)).toBe(true);
      if (pin.package) expect(pin.package.startsWith(ADAPTER_SCOPE)).toBe(true);
    }
  });

  it('every pin is an EXACT version, never a range', () => {
    for (const pin of ADAPTER_PINS) {
      expect(pin.version).toMatch(/^\d+\.\d+\.\d+$|^\d{4}\.\d{2}\.\d{2}$/);
      for (const arg of pin.args) {
        expect(arg).not.toContain('latest');
        expect(arg).not.toMatch(/[@^~]\s*\*/);
      }
    }
  });

  it('the pinned versions AGREE with the capability matrix T002 measured', () => {
    // ⚠️ A MATRIX MEASURED AT ONE VERSION AND AN ADAPTER SPAWNED AT ANOTHER IS A
    // MATRIX THAT DESCRIBES A PROGRAM NOBODY IS RUNNING. Promoting an adapter
    // without re-probing its capabilities fails HERE rather than shipping.
    for (const pin of ADAPTER_PINS) {
      const measured = ACP_CAPABILITIES[pin.harnessId];
      expect(measured).toBeDefined();
      expect(measured!.probedPin).toBe(pin.version);
    }
  });

  it('refuses to launch a harness it has no tested adapter for, by NAME', () => {
    const result = launchFor('windsurf') as { error: string };
    expect(result.error).toContain('no tested ACP adapter');
    // And it says the other tiers still work — never "unsupported".
    expect(result.error).toContain('Default or Minimum still work');
    expect(pinFor('windsurf')).toBeUndefined();
  });

  it('resolves a launch for a harness it does pin', () => {
    const launch = launchFor('claude-code') as { command: string; args: string[]; adapterVersion: string; kind: string };
    expect(launch.adapterVersion).toBe('0.70.0');
    // No bundle under a bare test run: the source-checkout fallback.
    expect(launch.kind).toBe('npx');
    expect(launch.args.join(' ')).toContain('0.70.0');
  });
});

describe('T083/T084 — the two npm adapters are BUNDLED, and run the installed harness', () => {
  const vendored = JSON.parse(readFileSync(join(__dirname, '..', 'build', 'adapters', 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  let resources: string;
  let bin: string;
  const saved = { resources: process.env.LANDFALL_TEST_RESOURCES_ROOT, path: process.env.PATH };

  beforeEach(() => {
    resources = mkdtempSync(join(tmpdir(), 'edge-adapters-'));
    bin = join(resources, 'bin');
    mkdirSync(bin);
    process.env.LANDFALL_TEST_RESOURCES_ROOT = resources;
    process.env.PATH = `${bin}:/usr/bin`;
  });
  afterEach(() => {
    if (saved.resources === undefined) delete process.env.LANDFALL_TEST_RESOURCES_ROOT;
    else process.env.LANDFALL_TEST_RESOURCES_ROOT = saved.resources;
    process.env.PATH = saved.path;
    rmSync(resources, { recursive: true, force: true });
  });

  function vendor(harnessId: string): string {
    const pin = pinFor(harnessId)!;
    const entry = join(resources, 'adapters', pin.launch!.entry);
    mkdirSync(join(entry, '..'), { recursive: true });
    writeFileSync(entry, '// adapter\n');
    return entry;
  }

  it('the vendored manifest pins EXACTLY the promoted versions, which are the probed ones', () => {
    // ⚠️ THREE TABLES, ONE VERSION. `build/adapters/package.json` is what the
    // bundle carries; `ADAPTER_PINS` is what runs; `ACP_CAPABILITIES` is what
    // was measured. A drift between any two ships a program nobody tested.
    const bundled = ADAPTER_PINS.filter((pin) => pin.launch);
    expect(bundled.map((pin) => pin.harnessId).sort()).toEqual(['claude-code', 'codex']);
    expect(Object.keys(vendored.dependencies).sort()).toEqual(bundled.map((pin) => pin.package!).sort());
    for (const pin of bundled) {
      expect(vendored.dependencies[pin.package!]).toBe(pin.version);
      expect(ACP_CAPABILITIES[pin.harnessId]!.probedPin).toBe(pin.version);
      // The entry is the package's own bin script, inside the package.
      expect(pin.launch!.entry.startsWith(`node_modules/${pin.package!}/`)).toBe(true);
    }
  });

  it('a bundled adapter is run by the app binary as Node, with the entry as its one argument', () => {
    const entry = vendor('claude-code');
    expect(bundledAdapterEntry('claude-code')).toBe(entry);
    const launch = launchFor('claude-code');
    expect('error' in launch).toBe(false);
    if ('error' in launch) return;
    expect(launch.kind).toBe('bundled');
    expect(launch.command).toBe(process.execPath);
    expect(launch.args).toEqual([entry]);
    expect(launch.args.join(' ')).not.toContain('npx');
  });

  it("hands the adapter the INSTALLED harness through the env var it honours, never a copy of its own", () => {
    vendor('claude-code');
    vendor('codex');
    // Not installed: nothing is invented; the adapter's own error names it.
    expect((launchFor('claude-code') as { env: Record<string, string> }).env).toEqual({});
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(join(bin, 'codex'), '#!/bin/sh\n', { mode: 0o755 });
    expect(resolveOnPath('claude')).toBe(join(bin, 'claude'));
    expect((launchFor('claude-code') as { env: Record<string, string> }).env).toEqual({ CLAUDE_CODE_EXECUTABLE: join(bin, 'claude') });
    expect((launchFor('codex') as { env: Record<string, string> }).env).toEqual({ CODEX_PATH: join(bin, 'codex') });
  });

  it('sets ELECTRON_RUN_AS_NODE for a bundled adapter and removes it for a native one — nothing else changes', () => {
    const base = { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', MY_MODEL_CREDENTIAL: 'kept' };
    const bundled = adapterEnv({ kind: 'bundled', env: { CLAUDE_CODE_EXECUTABLE: '/x/claude' } }, base);
    expect(bundled).toEqual({ ...base, ELECTRON_RUN_AS_NODE: '1', CLAUDE_CODE_EXECUTABLE: '/x/claude' });
    // `cursor agent acp` is not Electron: run as Node it would be a different
    // program. The variable the launchd daemon inherited must not leak into it.
    const native = adapterEnv({ kind: 'native', env: {} }, base);
    expect(native).toEqual({ PATH: '/usr/bin', MY_MODEL_CREDENTIAL: 'kept' });
    expect(native).not.toHaveProperty('ELECTRON_RUN_AS_NODE');
    expect(adapterEnv({ kind: 'npx', env: {} }, base)).not.toHaveProperty('ELECTRON_RUN_AS_NODE');
    // And the native pins have no bundled launch at all.
    for (const id of ['cursor', 'gemini-cli', 'copilot']) {
      expect(pinFor(id)!.launch).toBeUndefined();
      expect((launchFor(id) as { kind: string }).kind).toBe('native');
    }
  });
});

describe('T147 — discovery and the picker never claim more than was measured', () => {
  it('reports the Full tier as unavailable, WITH A REASON, for a harness with no adapter', () => {
    const harnesses = discoverHarnesses({ readConfig: () => undefined });
    const vscode = harnesses.find((h) => h.id === 'vscode')!;
    const full = vscode.tiers.find((t) => t.tier === 'full')!;
    expect(full.available).toBe(false);
    expect(full.reason).toContain('ships no ACP adapter');
  });

  it('marks the Full tier as blocking and a hookless harness as advisory (T174 (2))', () => {
    const harnesses = discoverHarnesses({ readConfig: () => undefined });
    for (const harness of harnesses) {
      const full = harness.tiers.find((t) => t.tier === 'full')!;
      // ⚠️ ONLY AN AVAILABLE TIER MAKES AN ENFORCEMENT CLAIM. An unavailable one
      // reports nothing, which is right: "guardrails block" beside a tier this
      // machine cannot attach at is a promise about a session that will never
      // exist.
      expect(full.guardrailEnforcement).toBe(full.available ? 'blocking' : undefined);
      const minimum = harness.tiers.find((t) => t.tier === 'minimum')!;
      // ⚠️ THE MINIMUM TIER REPORTS NO ENFORCEMENT AT ALL. Edge neither writes
      // nor owns it (FR-032), so a claim about its guardrails would be a claim
      // about the CLI's behaviour Landfall Edge is not entitled to make.
      expect(minimum.guardrailEnforcement).toBeUndefined();
    }
  });
});
