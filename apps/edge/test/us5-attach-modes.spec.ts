// us5-attach-modes.spec.ts — the attach-mode picker's rules, as data
// (Landfall Edge T130; FR-033, US5 AS3).
//
// The three rules, and each of them fails invisibly:
//
//   • FR-033 says state the tradeoffs "INCLUDING loss of the harness's native
//     interface". That clause is in the requirement because the Full tier's
//     cost is the one an investigator discovers AFTER agreeing, mid-incident,
//     when their terminal is no longer where the work happens. A picker that
//     listed three tiers by fidelity and mentioned the cost nowhere would
//     satisfy every other reading of the requirement.
//   • The Minimum tier's capability depends on WHICH MODE the CLI is in — 15
//     tools in direct mode, 8 in bridge mode with no vetting or publish verb at
//     all. "The Minimum tier can help with vetting" is true in one and false in
//     the other, so a description that does not name the mode is wrong half the
//     time.
//   • An unavailable tier that is HIDDEN turns "your Codex hooks are switched
//     off" into "Landfall does not support Codex".
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { discoverHarnesses } from '../src/daemon/harness/discover';
import {
  assertAttachAccepted,
  autoInstallTier,
  buildAttachHostView,
  hostCardSections,
  buildAttachModeView,
  buildAttachModeViews,
  MINIMUM_TIER_SURFACE,
  type AttachModeOption,
  type AttachModeView,
} from '../src/panel/ui/attach-modes';
import { createUs5Sandbox, type Us5Sandbox } from './support/us5-sandbox';

let sandbox: Us5Sandbox;
beforeEach(() => {
  sandbox = createUs5Sandbox();
});
afterEach(() => {
  sandbox.cleanup();
});

const viewFor = (id: string) => buildAttachModeView(discoverHarnesses().find((h) => h.id === id)!);

describe('every tier states what it costs', () => {
  it('no option has an empty tradeoff list — not even the recommended one', () => {
    sandbox.installBinary('claude');
    sandbox.installBinary('landfall');
    for (const view of buildAttachModeViews(discoverHarnesses())) {
      for (const option of view.options) {
        expect(option.tradeoffs.length).toBeGreaterThan(0);
      }
    }
  });

  it('the Full tier names the loss of the harness\'s own interface FIRST', () => {
    // FR-033's named clause, and first in the list because it is the cost people
    // discover last.
    sandbox.installBinary('claude');
    const full = viewFor('claude-code').options.find((o) => o.tier === 'full')!;
    expect(full.tradeoffs[0]).toMatch(/Landfall's interface, not your harness's own/);
  });

  it('the Default tier says exactly what it writes and that it is reversible', () => {
    sandbox.installBinary('claude');
    const def = viewFor('claude-code').options.find((o) => o.tier === 'default')!;
    const text = def.tradeoffs.join(' ');
    expect(text).toContain('one marked entry');
    expect(text).toContain('removed exactly on uninstall');
    expect(text).toContain('keep your harness');
  });
});

describe('the Minimum tier is anchored to the CLI\'s real tool surface', () => {
  const fixture = JSON.parse(
    readFileSync(join(__dirname, 'fixtures', 'minimum-tier-tool-surface.json'), 'utf8'),
  ) as {
    modes: { direct: { count: number }; bridge: { count: number } };
    union: { count: number };
    capabilityCeiling: { bridgeMode: { hasDirectVettingVerb: boolean; hasDirectPublishVerb: boolean } };
  };

  it('uses T009\'s recorded counts, not a second copy of them', () => {
    // The fixture is itself asserted (T009) to be DERIVED from tools.go rather
    // than transcribed, so this chain ends at the CLI's own source. A change to
    // the CLI's surface breaks a test here rather than leaving this panel
    // quietly lying about what an investigator's agent can do.
    expect(MINIMUM_TIER_SURFACE.directToolCount).toBe(fixture.modes.direct.count);
    expect(MINIMUM_TIER_SURFACE.bridgeToolCount).toBe(fixture.modes.bridge.count);
    expect(MINIMUM_TIER_SURFACE.unionToolCount).toBe(fixture.union.count);
  });

  it('says WHICH MODE it means, and says bridge mode has no vetting verb', () => {
    sandbox.installBinary('claude');
    sandbox.installBinary('landfall');
    const minimum = viewFor('claude-code').options.find((o) => o.tier === 'minimum')!;
    const text = minimum.tradeoffs.join(' ');

    expect(text).toContain('Direct mode');
    expect(text).toContain('Bridge mode');
    expect(text).toContain(`${fixture.modes.direct.count} tools`);
    expect(text).toContain(`${fixture.modes.bridge.count}`);
    // The tier's real capability ceiling for US4, stated rather than left to be
    // discovered when somebody's agent cannot take part in a decision.
    expect(fixture.capabilityCeiling.bridgeMode.hasDirectVettingVerb).toBe(false);
    expect(text).toContain('NO vetting or publishing verb');
  });

  it('says Landfall Edge neither installs nor removes it', () => {
    // FR-032. It is also why the uninstaller reports a CLI-owned registration
    // `left-in-place`, and an investigator reading this screen should know the
    // two tools are separate before they wonder why one did not remove the
    // other.
    sandbox.installBinary('claude');
    sandbox.installBinary('landfall');
    const minimum = viewFor('claude-code').options.find((o) => o.tier === 'minimum')!;
    expect(minimum.tradeoffs.join(' ')).toContain('neither installs nor removes');
  });
});

describe('unavailable tiers are shown, with their reason', () => {
  it('renders all three tiers even when only one is selectable', () => {
    sandbox.installBinary('code');
    sandbox.installBinary('landfall');
    const view = viewFor('vscode');
    expect(view.options.map((o) => o.tier)).toEqual(['full', 'default', 'minimum']);
    expect(view.options.filter((o) => o.selectable)).toHaveLength(1);
  });

  it('every unselectable option carries a reason — never a bare disabled row', () => {
    const view = viewFor('claude-code');
    for (const option of view.options.filter((o) => !o.selectable)) {
      expect(option.unavailableReason).toBeTruthy();
    }
  });

  it('a harness with nothing available gets ONE honest sentence, not three dead rows', () => {
    const view = viewFor('windsurf');
    expect(view.noOptionsReason).toContain('was not found on this machine');
  });

  it('distinguishes "installed but not instrumentable" from "not found"', () => {
    sandbox.installApp('Windsurf');
    const view = viewFor('windsurf');
    expect(view.installed).toBe(true);
    expect(view.noOptionsReason).toContain('is installed, but Landfall cannot instrument it');
  });
});

describe('availability comes from discovery, never from the copy', () => {
  it('marks the recommended tier as the one discovery reports as best', () => {
    sandbox.installBinary('claude');
    sandbox.installBinary('npx'); // the Full tier's npx precondition (T010)
    sandbox.installBinary('landfall');
    const view = viewFor('claude-code');
    const recommended = view.options.filter((o) => o.recommended);
    expect(recommended).toHaveLength(1);
    expect(recommended[0]!.tier).toBe('full');
  });

  it('carries discovery\'s MEASURED caveats through to the option', () => {
    // Two answers to "can this machine do Full?" is one too many, and the one
    // that would drift is the one written next to the copy.
    sandbox.installApp('Cursor');
    const full = viewFor('cursor').options.find((o) => o.tier === 'full')!;
    expect(full.measuredCaveats.join(' ')).toContain('does not accept embedded context');
  });

  it('the config path is shown for every harness, before anything is written', () => {
    // An investigator deciding whether to let Landfall write anything should be
    // able to see WHERE before they agree, not after.
    sandbox.installBinary('claude');
    expect(viewFor('claude-code').configPath).toContain('.claude/settings.json');
  });
});

describe('a HOST row states the Full tier’s cost and the owner’s steps (feature 20260905-104436, T039)', () => {
  const base = {
    hostId: 'buzz',
    displayName: 'Buzz Desktop',
    installed: true,
  };

  it('an absent host is shown with its reason, never hidden (Rule 3)', () => {
    const view = buildAttachHostView({ ...base, installed: false, reason: 'Buzz Desktop is not installed (looked for Buzz.app in /Applications)' });
    expect(view.installed).toBe(false);
    expect(view.unavailableReason).toMatch(/not installed/);
    expect(view.state).toBe('detached');
  });

  it('carries the Full tier’s own tradeoffs FIRST, then the host-specific one', () => {
    const view = buildAttachHostView(base);
    expect(view.tradeoffs[0]).toMatch(/Landfall's interface, not your harness's own/);
    expect(view.tradeoffs.at(-1)).toMatch(/writes nothing into Buzz/);
    expect(view.summary).toContain('spawns Landfall Edge');
  });

  it('while pending, carries the daemon’s one sentence and the snapshot file, nothing to paste (buzz-one-action §2)', () => {
    const view = buildAttachHostView({
      ...base,
      attachment: { state: 'pending' },
      instruction: "In Buzz, import landfall.agent.json (it's selected in Finder), then Save.",
      snapshotPath: '/Users/me/Library/Application Support/ai.landfalls.edge/buzz/landfall.agent.json',
    });
    expect(view.state).toBe('pending');
    expect(view.stateLabel).toBe('waiting for Buzz…');
    expect(view.instruction).toContain('import landfall.agent.json');
    expect(view.snapshotPath).toMatch(/landfall\.agent\.json$/);
    expect(JSON.stringify(view)).not.toMatch(/paste|channel/i);
  });

  it('a verified attachment names the owner’s archive step for the detach', () => {
    const view = buildAttachHostView({
      ...base,
      attachment: { state: 'verified', channelId: 'chan-1', agentPubkey: 'f'.repeat(64), displayName: 'Landfall' },
    });
    expect(view.state).toBe('verified');
    expect(view.stateLabel).toMatch(/attached/);
    expect(view.ownerStep).toBe(`buzz agents archive ${'f'.repeat(64)}`);
  });

  describe('hostCardSections — an attachment record outlives the host (PR #2185 review)', () => {
    it('a verified attachment on a machine where Buzz is no longer detected still shows its state and Detach', () => {
      const sections = hostCardSections({ installed: false, state: 'verified' });
      expect(sections).toEqual({ unavailable: true, attachForm: false, instruction: false, detach: true });
    });

    it('an installed, detached host offers the attach button and nothing to detach', () => {
      expect(hostCardSections({ installed: true, state: 'detached' })).toEqual({
        unavailable: false,
        attachForm: true,
        instruction: false,
        detach: false,
      });
    });

    it('pending shows the instruction (and Detach, to abandon the attempt)', () => {
      expect(hostCardSections({ installed: true, state: 'pending' })).toEqual({
        unavailable: false,
        attachForm: false,
        instruction: true,
        detach: true,
      });
    });

    it('an absent host with no attachment shows only its reason', () => {
      expect(hostCardSections({ installed: false, state: 'detached' })).toEqual({
        unavailable: true,
        attachForm: false,
        instruction: false,
        detach: false,
      });
    });
  });
});

function option(tier: 'full' | 'default' | 'minimum', selectable: boolean): AttachModeOption {
  return {
    tier,
    label: tier,
    summary: 'summary',
    tradeoffs: ['a tradeoff'],
    selectable,
    measuredCaveats: [],
    recommended: tier === 'full',
  };
}

function view(options: AttachModeOption[]): AttachModeView {
  return {
    harnessId: 'claude-code',
    displayName: 'Claude Code',
    installed: true,
    configPath: '/Users/sam/.claude/settings.json',
    options,
    preconditions: [],
  };
}

describe('autoInstallTier — a one-click button never auto-attaches Full (2026-09-11)', () => {
  it("prefers Default over Full even though Full is 'recommended'", () => {
    // The exact bug: `recommended` is true on Full (it is the best-fidelity
    // tier), but Full cannot complete from a single click — it needs a live
    // ACP session from the investigator's own editor.
    expect(autoInstallTier(view([option('full', true), option('default', true)]))).toBe('default');
  });

  it('falls to Minimum when Default is not selectable', () => {
    expect(autoInstallTier(view([option('full', true), option('minimum', true)]))).toBe('minimum');
  });

  it('returns undefined when only Full is selectable — nothing a one-click button can do', () => {
    expect(autoInstallTier(view([option('full', true)]))).toBeUndefined();
  });

  it('returns undefined when nothing is selectable at all', () => {
    expect(autoInstallTier(view([option('full', false)]))).toBeUndefined();
  });
});

describe('assertAttachAccepted — the fix for "I clicked install, nothing happened" (2026-09-11)', () => {
  it('does nothing on an accepted attach — the caller proceeds', () => {
    expect(() =>
      assertAttachAccepted({ outcome: 'accepted', idempotencyKey: 'k1' }),
    ).not.toThrow();
  });

  it("throws the daemon's own reason on a rejected attach, rather than resolving silently", () => {
    // The exact bug, reproduced: clicking Install on Claude Code's Full tier
    // returned `{outcome: 'rejected-locally', reason: 'attaching at the
    // "full" tier is not available yet — Landfall Edge can attach claude-code
    // at the default tier'}` from the real daemon, and nothing surfaced it.
    expect(() =>
      assertAttachAccepted({
        outcome: 'rejected-locally',
        idempotencyKey: 'k2',
        reason: 'attaching at the "full" tier is not available yet',
      }),
    ).toThrow('attaching at the "full" tier is not available yet');
  });

  it('throws a fallback message when rejected with no reason given', () => {
    expect(() => assertAttachAccepted({ outcome: 'rejected-locally', idempotencyKey: 'k3' })).toThrow(
      /declined/i,
    );
  });

  it('throws when the daemon did not answer at all (a transport failure)', () => {
    expect(() => assertAttachAccepted(undefined)).toThrow(/did not answer/i);
  });
});
