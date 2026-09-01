// T215 — the Chromium CVE maintenance commitment is real, and this file is what
// stops it from becoming decorative.
//
// `research.md` R1 accepted Electron's Chromium CVE cadence as a genuine ongoing
// cost that Tauri and Swift do not carry, and closed with *"worth an explicit
// maintenance commitment."* T215 is that commitment; `apps/edge/README.md`'s
// "Chromium CVE maintenance commitment" section is where it is written down.
//
// ── WHY A COMMITMENT NEEDS A TEST AT ALL ────────────────────────────────────
//
// A maintenance promise in a README has exactly one failure mode, and it is
// silent: somebody bumps `package.json`'s `electron` pin, the README keeps
// naming the old major, and the document that is supposed to tell an operator
// which Chromium they are exposed to now tells them the wrong one. Nothing goes
// red. The promise still reads as kept.
//
// So the two are asserted to agree. A bump that edits one and not the other
// fails here and names both places, which makes updating the commitment part of
// the bump rather than a thing to remember afterwards.
//
// ── WHAT THIS FILE DELIBERATELY DOES NOT DO ─────────────────────────────────
//
// It does NOT check upstream. It cannot: there is no network in the verify path,
// and a test that hit `electronjs.org` would be a flaky dependency on somebody
// else's uptime inside a per-PR gate. More importantly it would be the wrong
// shape — "is our pin still supported upstream" is a question with a moving
// answer, and encoding a moving answer as a passing test is how a stale bound
// becomes an enforced one. The README says the supported-window numbers must be
// re-read from upstream at each bump, and that instruction is what this file
// checks is still present, not the numbers themselves.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { REPO_ROOT } from './setup/require-cli-submodule';

const EDGE_DIR = join(REPO_ROOT, 'apps', 'edge');

const readme = readFileSync(join(EDGE_DIR, 'README.md'), 'utf8');
const packageJson = JSON.parse(readFileSync(join(EDGE_DIR, 'package.json'), 'utf8')) as {
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
};

/** The section this commitment lives in, isolated so a stray "Electron 44" in
 * some other part of the README cannot satisfy the check. */
function commitmentSection(): string {
  const start = readme.indexOf('## Chromium CVE maintenance commitment');
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = readme.slice(start + 1);
  const end = rest.indexOf('\n## ');
  return end === -1 ? rest : rest.slice(0, end);
}

/** The pinned major, from whichever dependency block `electron` sits in. */
function pinnedElectronMajor(): number {
  const spec =
    packageJson.devDependencies?.electron ?? packageJson.dependencies?.electron;
  expect(typeof spec).toBe('string');
  const major = /(\d+)/.exec(spec as string)?.[1];
  expect(major).toBeDefined();
  return Number(major);
}

describe('Chromium CVE maintenance commitment (T215)', () => {
  it('exists as its own section in apps/edge/README.md', () => {
    expect(readme).toContain('## Chromium CVE maintenance commitment');
  });

  it('names the SAME electron major that package.json actually pins', () => {
    const major = pinnedElectronMajor();
    // The whole point of the check: the document an operator reads to learn
    // which Chromium they are exposed to must name the version they are on.
    expect(commitmentSection()).toContain(`Electron ${major}`);
  });

  it('states a bound in DAYS, not an intention to keep up', () => {
    // "we track Electron releases" is not a commitment — it has no failure
    // condition and therefore cannot be missed. A number of days can be.
    expect(commitmentSection().replace(/\*/g, '')).toMatch(/\bwithin \d+ days\b/);
  });

  it('sends the reader upstream for the support window rather than trusting this repo', () => {
    // The 3-major / ~8-week / ~24-week figures are upstream's and they move.
    // Recording them without this instruction is how a cadence goes wrong
    // silently, which is the failure this whole file exists to prevent.
    expect(commitmentSection()).toContain('electron-timelines');
    expect(commitmentSection()).toMatch(/re-read from upstream/i);
  });

  it('binds the commitment to SHIPPING, and names the channel that reaches installs', () => {
    // A desktop fix protects nobody who has not installed it. A commitment that
    // stopped at "we bump the pin" would be a commitment to feel current.
    const section = commitmentSection();
    expect(section).toMatch(/FR-048/);
    expect(section).toMatch(/install/i);
  });
});
