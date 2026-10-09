// updater.spec.ts — in-place updates only where they can work
// (specs/20260914-090029-edge-desktop-parity, T093; self-install §5).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  MANAGED_PREFERENCE_DOMAIN,
  MANAGED_UPDATES_KEY,
  compiledAsSigned,
  readManagedUpdatesDisabled,
  readUpdateFeed,
  updaterDecision,
} from '../src/panel/updater';

const EDGE = join(__dirname, '..');
const read = (rel: string): string => readFileSync(join(EDGE, rel), 'utf8');

describe('the decision is a matrix, and "unsigned" wins every row', () => {
  const on = { signed: true, packaged: true, managedDisabled: false, feedUrl: 'https://edge-dl.landfalls.ai' };

  it('runs only signed + packaged + not managed off + a feed', () => {
    expect(updaterDecision(on)).toEqual({ run: true, reason: 'checking https://edge-dl.landfalls.ai' });
  });

  it('an unsigned build has no updater, and says how it updates instead', () => {
    expect(updaterDecision({ ...on, signed: false })).toEqual({ run: false, reason: 'unsigned build: update by downloading the new DMG' });
    // Even with everything else in place.
    expect(updaterDecision({ ...on, signed: false, managedDisabled: false }).run).toBe(false);
  });

  it('a managed preference forces it off on a signed build', () => {
    expect(updaterDecision({ ...on, managedDisabled: true })).toEqual({ run: false, reason: 'updates are managed by your organization' });
  });

  it('a dev run and a build without a feed are off', () => {
    expect(updaterDecision({ ...on, packaged: false }).run).toBe(false);
    expect(updaterDecision({ ...on, feedUrl: undefined }).run).toBe(false);
  });

  it('under jest — and in any unsigned build — the compile-time define is false', () => {
    expect(compiledAsSigned()).toBe(false);
  });
});

describe('the two probes', () => {
  it("reads the managed preference through `defaults read` in the app's own domain, truthy values only", () => {
    const calls: string[][] = [];
    const exec = (file: string, args: readonly string[]): Buffer => {
      calls.push([file, ...args]);
      return Buffer.from('1\n');
    };
    expect(readManagedUpdatesDisabled(exec as never)).toBe(true);
    expect(calls).toEqual([['defaults', 'read', MANAGED_PREFERENCE_DOMAIN, MANAGED_UPDATES_KEY]]);
    expect(MANAGED_PREFERENCE_DOMAIN).toBe('ai.landfalls.edge');
    for (const value of ['0', 'false', 'no', '', 'garbage']) {
      expect(readManagedUpdatesDisabled((() => Buffer.from(value)) as never)).toBe(false);
    }
    // Absent (defaults exits 1): not disabled.
    expect(
      readManagedUpdatesDisabled((() => {
        throw new Error('does not exist');
      }) as never),
    ).toBe(false);
  });

  it('reads the feed from the bundled edge-config.json, https only, and nothing without a bundle', () => {
    expect(readUpdateFeed(undefined)).toBeUndefined();
    expect(readUpdateFeed(join(EDGE, 'build'))).toBe('https://edge-dl.landfalls.ai');
  });
});

describe('the gate is structural, not a preference', () => {
  it('main.ts starts the updater only through the decision, and only a signed build reaches it', () => {
    const main = read('src/panel/main.ts');
    expect(main).toContain('signed: compiledAsSigned()');
    expect(main).toContain('if (decision.run) {');
    const updater = read('src/panel/updater.ts');
    expect(updater).toContain("typeof __EDGE_SIGNED__ !== 'undefined' && __EDGE_SIGNED__ === true");
    // Bundled (a static import), and touched only inside `startUpdater`.
    expect(updater).toContain("import { autoUpdater } from 'electron-updater'");
    // Code only: the header explains why a require would be wrong.
    expect(updater.replace(/^\s*\/\/.*$/gm, '')).not.toContain("require('electron-updater')");
    const body = updater.slice(updater.indexOf('export function startUpdater'));
    const before = updater.slice(0, updater.indexOf('export function startUpdater'));
    expect(before.match(/autoUpdater\./g)).toBeNull();
    expect(body).toContain('autoUpdater.setFeedURL');
  });

  it('the built main bundle carries electron-updater and no live require of it', () => {
    const built = join(EDGE, 'dist', 'main', 'index.js');
    if (!existsSync(built)) return; // `nx run edge:build` has not run here; the assertion is for a built tree.
    const js = readFileSync(built, 'utf8');
    expect(js).not.toContain('require("electron-updater")');
    expect(js).toContain('setFeedURL');
    // Every remaining require is the runtime's (electron, a node builtin) or
    // one of this build's own chunks.
    for (const m of js.matchAll(/require\("([^"]+)"\)/g)) {
      expect(m[1]).toMatch(/^(electron|node:[a-z_]+|[a-z_]+|\.\/[\w.-]+\.js)$/);
    }
  });

  it('an unsigned build has no updater UI: nothing in the menu or Settings offers a check', () => {
    for (const rel of ['src/panel/app-menu.ts', 'src/panel/ui/Settings.tsx', 'src/panel/ui/NavRail.tsx']) {
      expect(read(rel)).not.toMatch(/[Cc]heck for [Uu]pdates|checkForUpdates/);
    }
  });

  it('the define is compiled from EDGE_SIGNED, which the release workflow sets from can_sign, after the signing check', () => {
    const vite = read('electron.vite.config.ts');
    expect(vite).toContain("__EDGE_SIGNED__: JSON.stringify(process.env.EDGE_SIGNED === 'true')");
    expect(vite).toContain("'electron-updater'");
    const workflow = readFileSync(join(EDGE, '..', '..', '.github', 'workflows', 'release-edge.yml'), 'utf8');
    const signing = workflow.indexOf('- name: Determine signing availability');
    const build = workflow.indexOf('- name: Build\n');
    expect(signing).toBeGreaterThan(0);
    expect(build).toBeGreaterThan(signing);
    expect(workflow).toContain('EDGE_SIGNED: ${{ steps.signing.outputs.can_sign }}');
    // The feed is published only for a signed build.
    expect(workflow).toMatch(/- name: Publish the update feed\n\s+if: steps\.signing\.outputs\.can_sign == 'true'/);
  });

  it('the feed electron-builder writes latest-mac.yml for is the one the bundled config names', () => {
    const builder = read('electron-builder.yml');
    const url = /publish:\n\s+provider: generic\n\s+url: (\S+)/.exec(builder)?.[1];
    expect(url).toBe(JSON.parse(read('build/edge-config.json')).updateFeed);
    expect(read('project.json')).toContain('--publish never');
    // Bundled, not required from a node_modules the bundle does not ship.
    expect(JSON.parse(read('package.json')).dependencies['electron-updater']).toBe('6.8.9');
  });
});
