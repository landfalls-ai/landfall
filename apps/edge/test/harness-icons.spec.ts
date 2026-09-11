// harness-icons.spec.ts — `iconDataUrlFor`/`harnessIcons`, found/added
// 2026-09-11 (real harness icons, read from each harness's own installed
// .app bundle — see `daemon/harness/icons.ts`'s own header on why this is
// legitimate and where its real limits are).
//
// A separate file from `us5-discovery.spec.ts`, for the same reason
// `icons.ts` is a separate file from `discover.ts`: this module spawns a
// process (`sips`) on purpose, and `us5-discovery.spec.ts` (specifically
// "is read-only in source: no write, no spawn, no socket") asserts that
// `discover.ts` never does.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { harnessIcons, iconDataUrlFor } from '../src/daemon/harness/icons';

const INFO_PLIST_HEADER = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>`;
const INFO_PLIST_FOOTER = `</dict>
</plist>
`;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'landfall-edge-icons-'));
  process.env.LANDFALL_TEST_APP_ROOT = root;
});
afterEach(() => {
  delete process.env.LANDFALL_TEST_APP_ROOT;
  rmSync(root, { recursive: true, force: true });
});

/** Builds `<root>/<appName>.app/Contents/Info.plist` (+ `Resources/<icon>` if
 * `iconBytes` is given), matching the real shape every checked harness —
 * including Landfall Edge's own — ships. */
function installBundle(appName: string, iconFile: string | undefined, iconBytes?: Buffer): void {
  const resources = join(root, `${appName}.app`, 'Contents', 'Resources');
  mkdirSync(resources, { recursive: true });
  const keyPair = iconFile
    ? `  <key>CFBundleIconFile</key>\n  <string>${iconFile}</string>\n`
    : '';
  writeFileSync(
    join(root, `${appName}.app`, 'Contents', 'Info.plist'),
    `${INFO_PLIST_HEADER}\n${keyPair}${INFO_PLIST_FOOTER}`,
  );
  if (iconFile && iconBytes) {
    writeFileSync(join(resources, iconFile.endsWith('.icns') ? iconFile : `${iconFile}.icns`), iconBytes);
  }
}

describe('iconDataUrlFor', () => {
  it('returns undefined for a harness with no app bundle at all (a bare CLI)', () => {
    // claude-code, codex, gemini-cli and copilot are all bare binaries on
    // PATH — nothing on disk to legitimately read an icon from.
    expect(iconDataUrlFor('claude-code')).toBeUndefined();
    expect(iconDataUrlFor('codex')).toBeUndefined();
  });

  it('returns undefined when the app bundle is not installed on this machine', () => {
    expect(iconDataUrlFor('cursor')).toBeUndefined();
  });

  it("converts the app's own .icns via sips and returns a data: URL", () => {
    installBundle('Cursor', 'Cursor.icns', Buffer.from('fake-icns-bytes'));
    const pngBytes = Buffer.from('fake-png-bytes');
    const fakeExec = ((file: string, args: readonly string[]) => {
      expect(file).toBe('sips');
      // The --out path is the last argument.
      const outPath = args[args.length - 1];
      writeFileSync(outPath, pngBytes);
      return '';
    }) as never;

    const dataUrl = iconDataUrlFor('cursor', fakeExec);

    expect(dataUrl).toBe(`data:image/png;base64,${pngBytes.toString('base64')}`);
  });

  it('appends .icns when CFBundleIconFile omits the extension (a real shape some apps use)', () => {
    installBundle('Cursor', 'Cursor', Buffer.from('fake-icns-bytes'));
    const fakeExec = ((_file: string, args: readonly string[]) => {
      const outPath = args[args.length - 1];
      writeFileSync(outPath, Buffer.from('png'));
      return '';
    }) as never;

    expect(iconDataUrlFor('cursor', fakeExec)).toBeDefined();
  });

  it('returns undefined when Info.plist has no CFBundleIconFile at all (an Asset Catalog icon)', () => {
    // A modern app compiling its icon into a .car asset catalog instead of a
    // loose .icns — real, and deliberately not handled (this file's own
    // header: no .car parsing without real Apple tooling this repo doesn't
    // have).
    installBundle('Cursor', undefined);
    expect(iconDataUrlFor('cursor')).toBeUndefined();
  });

  it('returns undefined when sips fails, rather than throwing', () => {
    installBundle('Cursor', 'Cursor.icns', Buffer.from('fake-icns-bytes'));
    const throwingExec = (() => {
      throw new Error('sips: command not found');
    }) as never;

    expect(() => iconDataUrlFor('cursor', throwingExec)).not.toThrow();
    expect(iconDataUrlFor('cursor', throwingExec)).toBeUndefined();
  });

  it('honours LANDFALL_TEST_APP_ROOT — the same seam discover.ts uses, for the same reason', () => {
    // /Applications is a fixed OS location with no per-user env var of its
    // own; without this seam a test could never install a fake bundle.
    expect(iconDataUrlFor('vscode')).toBeUndefined();
    installBundle('Visual Studio Code', 'Code.icns', Buffer.from('fake'));
    const fakeExec = ((_file: string, args: readonly string[]) => {
      writeFileSync(args[args.length - 1], Buffer.from('png'));
      return '';
    }) as never;
    expect(iconDataUrlFor('vscode', fakeExec)).toBeDefined();
  });
});

describe('harnessIcons', () => {
  it('resolves only the harnesses that actually have an icon, silently skipping the rest', () => {
    installBundle('Cursor', 'Cursor.icns', Buffer.from('fake'));
    const fakeExec = ((_file: string, args: readonly string[]) => {
      writeFileSync(args[args.length - 1], Buffer.from('png'));
      return '';
    }) as never;

    const icons = harnessIcons(['claude-code', 'cursor', 'vscode'], fakeExec);

    expect(Object.keys(icons)).toEqual(['cursor']);
    expect(icons.cursor).toContain('data:image/png;base64,');
  });

  it('returns an empty object for a harness list with nothing installed, never throws', () => {
    expect(() => harnessIcons(['claude-code', 'codex', 'gemini-cli', 'copilot'])).not.toThrow();
    expect(harnessIcons(['claude-code', 'codex', 'gemini-cli', 'copilot'])).toEqual({});
  });
});
