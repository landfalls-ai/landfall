// icons.ts — a harness's OWN icon, read from its own installed .app bundle
// (Landfall Edge, operator directive 2026-09-11: "I want the harnesses to
// have their real icons, Claude Code its own Cursor should have its own
// original icons").
//
// ⚠️ DELIBERATELY NOT IN `discover.ts`. Same reason `shell-path.ts` isn't:
// `discover.ts`'s own tests (`us5-harness-fallback.spec.ts`, "is read-only
// in source: no write, no spawn, no socket") assert that file never spawns a
// process, a real invariant protecting FR-036/FR-043's "discovery cannot
// have a side effect" guarantee. Reading and converting an icon needs `sips`
// (macOS's own image tool) — a real, if harmless, subprocess — so it lives
// here, called separately from discovery, never by it.
//
// ⚠️ THIS READS A FILE THAT APP ALREADY SHIPS, THE SAME WAY FINDER DOES. It
// does not reproduce, redraw or store a trademarked logo from memory — Alfred,
// Spotlight and LaunchBar all show a third-party app's own icon the same way,
// by reading the `.icns` that app's own bundle carries in
// `Contents/Resources/`. There is no equivalent for a harness with no app
// bundle at all (a bare CLI binary on PATH — Claude Code, Codex CLI, Gemini
// CLI, Copilot CLI): there is nothing on disk to legitimately read, so those
// fall back to a plain initials monogram (`FirstRun.tsx`) rather than a
// fabricated brand mark.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Mirrors `discover.ts`'s own `appBundleCandidates('<name>')` calls for the
 * harnesses that HAVE a GUI app bundle at all — a small, separately-owned
 * lookup rather than an import, because this file must stay free to change
 * its own extraction strategy without touching discovery's exports. A
 * harness id missing here (every bare-CLI harness) has no bundle to read an
 * icon from, and `iconDataUrlFor` returns `undefined` for it — never an
 * error, and never a guess. */
const APP_BUNDLE_NAME: Readonly<Record<string, string>> = {
  cursor: 'Cursor',
  vscode: 'Visual Studio Code',
  'claude-desktop': 'Claude',
  windsurf: 'Windsurf',
};

function appRoot(): string {
  return process.env.LANDFALL_TEST_APP_ROOT || '/Applications';
}

/** Pulled from `Contents/Info.plist` by a plain string scan rather than a
 * real plist parser: every app bundle checked while building this (including
 * Landfall Edge's own, built by the same electron-builder default packaging
 * Cursor/VS Code/Claude Desktop/Windsurf all use, being Electron apps
 * themselves) ships `Info.plist` as literal XML with a `<key>CFBundleIconFile
 * </key><string>Name.icns</string>` pair — no binary-plist decoding needed.
 * A modern app that instead compiles its icon into an Asset Catalog
 * (`CFBundleIconName` pointing at a `.car` file, not a loose `.icns`) is
 * simply not extractable this way; `iconDataUrlFor` returns `undefined`
 * rather than guessing at `.car` parsing, which needs real Apple tooling
 * this file does not have.
 */
function iconFileName(infoPlistPath: string): string | undefined {
  const xml = readFileSync(infoPlistPath, 'utf8');
  const match = /<key>CFBundleIconFile<\/key>\s*<string>([^<]+)<\/string>/.exec(xml);
  if (!match) return undefined;
  const name = match[1].trim();
  return name.endsWith('.icns') ? name : `${name}.icns`;
}

/** Convert one `.icns` to a small square PNG via `sips` (macOS's own image
 * tool — no new dependency, and the exact tool `build/icon.icns` itself was
 * built with, in reverse). `execFn` is a seam so a test never actually
 * shells out.
 */
export function iconDataUrlFor(
  harnessId: string,
  execFn: typeof execFileSync = execFileSync,
): string | undefined {
  const appName = APP_BUNDLE_NAME[harnessId];
  if (!appName) return undefined; // No app bundle for this harness at all.

  const bundle = join(appRoot(), `${appName}.app`);
  const infoPlist = join(bundle, 'Contents', 'Info.plist');
  if (!existsSync(infoPlist)) return undefined;

  let icnsName: string | undefined;
  try {
    icnsName = iconFileName(infoPlist);
  } catch {
    return undefined;
  }
  if (!icnsName) return undefined;

  const icnsPath = join(bundle, 'Contents', 'Resources', icnsName);
  if (!existsSync(icnsPath)) return undefined;

  // 80x80: a real, crisp source for the 40px CSS box (`panel.css`'s
  // `.edge-firstrun__icon`) at up to 2x display density.
  const outPath = join(tmpdir(), `landfall-edge-harness-icon-${harnessId}.png`);
  try {
    execFn('sips', ['-s', 'format', 'png', '-z', '80', '80', icnsPath, '--out', outPath], {
      timeout: 5000,
      stdio: 'ignore',
    });
    const png = readFileSync(outPath);
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return undefined;
  }
}

/**
 * Every harness that could plausibly have an icon, resolved once. Called at
 * most once per daemon run in practice (`main.ts` caches the result — see
 * its own call site), since re-running `sips` on every poll would be pure
 * waste for artwork that does not change while the daemon is up.
 */
export function harnessIcons(
  harnessIds: readonly string[],
  execFn: typeof execFileSync = execFileSync,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const id of harnessIds) {
    const dataUrl = iconDataUrlFor(id, execFn);
    if (dataUrl) result[id] = dataUrl;
  }
  return result;
}
