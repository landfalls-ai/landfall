// T009 — the Minimum-tier baseline fixture, checked against the real source.
//
// The fixture is only worth having if it is DERIVED from
// external/landfall-cli/internal/tools/tools.go rather than transcribed from a
// prose contract. A transcription drifts silently; a derivation fails the
// moment the CLI's surface moves, which is exactly the signal FR-032's
// "unmodified" claim needs.
//
// This spec is deliberately NOT the FR-032 regression check itself — that is
// T120, in a later phase, which diffs Edge's own view of the tier. This one
// asserts the fixture is currently true of the pinned source, so T120 has
// something trustworthy to diff against.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import fixture from './fixtures/minimum-tier-tool-surface.json';
import {
  CLI_PINNED_COMMIT,
  CLI_SUBMODULE_PATH,
  REPO_ROOT,
  assertCliSubmoduleAtPin,
} from './setup/require-cli-submodule';

const TOOLS_GO = join(CLI_SUBMODULE_PATH, 'internal', 'tools', 'tools.go');

/**
 * Every `Name: "..."` in tools.go, in source order. The file declares each MCP
 * tool as an `mcp.Tool` struct literal whose first field is `Name`, so this is
 * a faithful enumeration rather than a heuristic — and it is checked below
 * against the fixture's own counts, which would break if the shape changed.
 */
function toolNamesInSourceOrder(): string[] {
  const src = readFileSync(TOOLS_GO, 'utf8');
  return [...src.matchAll(/^\s*Name:\s*"([a-z_]+)"/gm)].map((m) => m[1]);
}

/** The seven verbs the bridge mode filters out, read from the `movedToWorker` map. */
function movedToWorkerInSource(): string[] {
  const src = readFileSync(TOOLS_GO, 'utf8');
  const block = /movedToWorker\s*:?=\s*map\[string\]bool\{([\s\S]*?)\}/.exec(src);
  if (!block) throw new Error('movedToWorker map not found in tools.go');
  return [...block[1].matchAll(/"([a-z_]+)"\s*:\s*true/g)].map((m) => m[1]);
}

describe('Minimum-tier tool surface baseline (T009)', () => {
  beforeAll(() => {
    // A fixture diffed against a different commit is not a regression check.
    assertCliSubmoduleAtPin();
  });

  it('records the pin it was read from', () => {
    expect(fixture.source.pin).toBe(CLI_PINNED_COMMIT);
    expect(fixture.source.path).toBe('internal/tools/tools.go');
  });

  it('enumerates exactly the tools tools.go declares — 20 distinct names', () => {
    const declared = toolNamesInSourceOrder();
    expect(new Set(declared).size).toBe(declared.length); // no duplicate declarations
    expect([...declared].sort()).toEqual([...fixture.union.tools].sort());
    expect(fixture.union.count).toBe(20);
    expect(declared).toHaveLength(20);
  });

  it('splits the declarations the way the source does: 17 base + record_activity + describe_widget_types + share_with_room', () => {
    const declared = toolNamesInSourceOrder();
    // Source TEXT order is the base literal, then record_activity (direct-mode
    // only, conditionally appended), then describe_widget_types (appended
    // unconditionally, present in BOTH modes — it is not "mode-only" the way
    // record_activity/share_with_room are, even though it textually sits
    // between them), then share_with_room (bridge-mode only). Regex order
    // follows the source text regardless of which runtime branch a reader's
    // eye follows, so this is the literal tail after the 17-entry base.
    expect(declared.slice(0, 17)).toEqual(fixture.baseLiteral.tools);
    expect(declared.slice(17)).toEqual([
      ...fixture.modeOnly.direct,
      'describe_widget_types',
      ...fixture.modeOnly.bridge,
    ]);
  });

  it('records the seven verbs bridge mode moves to the background worker', () => {
    expect([...movedToWorkerInSource()].sort()).toEqual([...fixture.movedToWorker.tools].sort());
    expect(fixture.movedToWorker.count).toBe(7);
  });

  it('direct mode is the base literal plus record_activity plus describe_widget_types — 19 tools', () => {
    expect(fixture.modes.direct.tools).toEqual([
      ...fixture.baseLiteral.tools,
      'record_activity',
      'describe_widget_types',
    ]);
    expect(fixture.modes.direct.tools).toHaveLength(fixture.modes.direct.count);
    expect(fixture.modes.direct.count).toBe(19);
  });

  it('bridge mode is the base literal minus the seven, plus describe_widget_types and share_with_room — 12 tools', () => {
    const moved = new Set(fixture.movedToWorker.tools);
    const expected = [
      ...fixture.baseLiteral.tools.filter((t) => !moved.has(t)),
      'describe_widget_types',
      'share_with_room',
    ];
    expect(fixture.modes.bridge.tools).toEqual(expected);
    expect(fixture.modes.bridge.tools).toHaveLength(fixture.modes.bridge.count);
    expect(fixture.modes.bridge.count).toBe(12);
  });

  it('the read-only tools (signals, landfall-cli#12; read_artifact, landfall-cli#14) appear identically in both modes, unlike the room-write verbs', () => {
    for (const verb of ['get_signal_catalog', 'query_signals', 'read_artifact']) {
      expect(fixture.modes.direct.tools).toContain(verb);
      expect(fixture.modes.bridge.tools).toContain(verb);
    }
  });

  it('records the capability ceiling: bridge mode has no direct vetting or publish verb', () => {
    // This is the consequence US4 has to design around, so it is asserted
    // rather than left as a note in a contract nobody diffs.
    const vettingAndPublish = [
      'post_finding',
      'note',
      'post_widget',
      'stage_claim',
      'corroborate_claim',
      'contest_claim',
      'flag_context',
    ];
    for (const verb of vettingAndPublish) {
      expect(fixture.modes.bridge.tools).not.toContain(verb);
      expect(fixture.modes.direct.tools).toContain(verb);
    }
    expect(fixture.capabilityCeiling.bridgeMode.hasDirectVettingVerb).toBe(false);
    expect(fixture.capabilityCeiling.bridgeMode.hasDirectPublishVerb).toBe(false);
  });

  it('agrees with contracts/minimum-tier-mcp.md, which states the same three counts', () => {
    // The contract is prose; this fixture is the executable copy. If they ever
    // disagree, the source wins and both must be corrected.
    const contract = readFileSync(
      join(REPO_ROOT, 'specs', '20260831-105509-landfall-edge', 'contracts', 'minimum-tier-mcp.md'),
      'utf8',
    );
    expect(contract).toContain('19 tools');
    expect(contract).toContain('12 tools');
    expect(contract).toContain('20 distinct tool names');
  });
});
