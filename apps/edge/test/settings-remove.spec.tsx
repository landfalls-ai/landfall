// settings-remove.spec.tsx — Settings → Remove Landfall Edge…
// (specs/20260914-090029-edge-desktop-parity, T092; self-install §4).
//
// The sheet renders the uninstaller's OWN lines (a dry run first, the real
// report after), and the bridge behind it is as narrow as the settings
// bridge always was: one boolean in, a report out, no path or argv from the
// renderer.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';

import { RemoveSheet, Settings } from '../src/panel/ui/Settings';
import type { UninstallReport } from '../src/panel/ui/daemon';

const session = { signedIn: true, email: 'a@example.test', orgName: 'Acme', orgSlug: 'acme', role: 'owner' };
const noop = async (): Promise<void> => undefined;

const plan: UninstallReport = {
  version: 1,
  ok: true,
  exitCode: 0,
  outcomes: [
    { displayName: '.claude/settings.json', status: 'removed', path: '/Users/me/.claude/settings.json', removedEntries: 1 },
    { displayName: 'Landfall Edge application', status: 'not-installed', detail: 'no package receipt (DMG install)' },
    { displayName: 'Landfall Edge LaunchAgent (per user)', status: 'removed', path: '/Users/me/Library/LaunchAgents/ai.landfalls.edge.plist' },
    { displayName: 'LaunchAgents/ai.landfalls.edge.plist', status: 'left-in-place', detail: 'root-owned; run landfall-edge-uninstall with sudo to remove it' },
  ],
};

describe('Settings → Remove Landfall Edge…', () => {
  it('"This machine" ends with the removal action, and the sheet is closed until asked', () => {
    const html = renderToStaticMarkup(<Settings session={session} onSignIn={noop} onSignOut={noop} onOpenOrgSwitcher={() => undefined} />);
    expect(html).toContain('>Remove Landfall Edge…<');
    expect(html).not.toContain('data-explains="remove-edge"');
  });

  it('the sheet lists the dry run\'s lines with the uninstaller\'s own statuses, then asks', () => {
    const html = renderToStaticMarkup(<RemoveSheet onClose={() => undefined} initialReport={plan} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('data-explains="remove-edge"');
    expect(html).toContain('.claude/settings.json');
    expect(html).toContain('no package receipt (DMG install)');
    expect(html).toContain('data-status="left-in-place"');
    expect(html).toContain('with sudo');
    expect(html).toContain('>Keep it<');
    expect(html).toContain('>Remove<');
    // Not done yet: the "move it to the Trash" line waits for the real run.
    expect(html).not.toContain('data-done="true"');
    expect(html).not.toContain('move it to the Trash');
  });

  it('opened from Settings with the seam, the sheet is present', () => {
    const html = renderToStaticMarkup(<Settings session={session} onSignIn={noop} onSignOut={noop} onOpenOrgSwitcher={() => undefined} initialRemoveOpen />);
    expect(html).toContain('data-explains="remove-edge"');
    expect(html).toContain('Checking what would be removed…');
  });
});

describe('the bridge behind it stays narrow', () => {
  const preload = readFileSync(join(__dirname, '..', 'src', 'panel', 'preload.ts'), 'utf8');
  const main = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');

  it('the settings bridge has exactly get, set and remove, and remove forwards one boolean', () => {
    const block = /const settingsBridge: EdgeSettingsBridge = \{([\s\S]*?)\n\};/.exec(preload)![1]!;
    expect(block.match(/^\s+(\w+):/gm)!.map((m) => m.trim().replace(':', ''))).toEqual(['get', 'set', 'remove']);
    expect(block).toContain("ipcRenderer.invoke('landfall-edge:remove', { dryRun: options?.dryRun === true })");
  });

  it('the main process decides the program and its argv; the renderer\'s value is read as a boolean only', () => {
    expect(main).toContain("ipcMain.handle('landfall-edge:remove'");
    expect(main).toContain('runBundledUninstaller(options?.dryRun === true)');
    expect(main).toMatch(/\[script, '--json', \.\.\.\(dryRun \? \['--dry-run'\] : \[\]\)\]/);
    expect(main).toContain("join(process.resourcesPath, 'main', 'uninstall.js')");
    expect(main).toContain("ELECTRON_RUN_AS_NODE: '1'");
  });
});
