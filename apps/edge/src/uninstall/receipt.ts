// receipt.ts — layer 1 of the uninstaller: Edge's OWN files (Landfall Edge T132).
//
// ⚠️ THE PKG RECEIPT IS THE BILL OF MATERIALS, AND THERE IS NO HARDCODED PATH
// LIST ANYWHERE IN THIS FILE. `pkgutil --files ai.landfalls.edge` enumerates
// exactly what THIS INSTALLED VERSION put on disk — not what the version running
// the uninstall believes it put there. Those two differ the moment a machine
// installs 0.3 and uninstalls with 0.5, and a compiled-in list is wrong in a way
// that is invisible for as long as nobody diffs a machine: files simply stay
// behind, and the first person to notice is a security reviewer a year later
// asking why a removed product still has an app bundle.
//
// macOS gives this for free and almost nobody uses it. That is the whole
// argument for using it.
//
// ⚠️ AND `pkgutil --forget` COMES LAST. Forgetting the receipt first would
// destroy the bill of materials in the middle of the operation that needs it, so
// a failure halfway through would leave files behind AND no way to enumerate
// them. Remove, then forget.
import { spawnSync } from 'node:child_process';

/** How this module runs `pkgutil`. Injected so the test suite never needs a real
 * installed receipt — and so the SC-010 harness can drive a synthetic bill of
 * materials against a sandboxed root. */
export type CommandRunner = (argv: string[]) => { status: number; stdout: string; stderr: string };

export const spawnRunner: CommandRunner = (argv) => {
  const result = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8' });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
};

/** The package identifier the MDM pkg installs under. Single declaration —
 * `build/make-pkg.sh`, `build/distribution.xml` and this file must agree, and a
 * test asserts they do. */
export const PKG_IDENTIFIER = 'ai.landfalls.edge';

export interface PkgReceipt {
  installed: boolean;
  /** The volume the package was installed on, from `--pkg-info`. */
  volume: string;
  /** The install-location prefix, from `--pkg-info`. */
  installLocation: string;
  /** Paths relative to `volume`/`installLocation`, exactly as `--files` prints
   * them (files AND directories, in installation order). */
  relativePaths: string[];
}

/**
 * Read the receipt for `identifier`.
 *
 * A missing receipt is `installed: false` — NOT an error. Uninstalling something
 * that was never installed is a normal, successful operation that reports
 * `not-installed`; making it an error would give every MDM console a red device
 * for a machine that is in exactly the desired state.
 */
export function readPkgReceipt(identifier = PKG_IDENTIFIER, run: CommandRunner = spawnRunner): PkgReceipt {
  const info = run(['pkgutil', '--pkg-info', identifier]);
  if (info.status !== 0) {
    return { installed: false, volume: '/', installLocation: '', relativePaths: [] };
  }
  const volume = fieldOf(info.stdout, 'volume') || '/';
  const installLocation = fieldOf(info.stdout, 'location');
  const files = run(['pkgutil', '--files', identifier]);
  if (files.status !== 0) {
    return { installed: true, volume, installLocation, relativePaths: [] };
  }
  const relativePaths = files.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return { installed: true, volume, installLocation, relativePaths };
}

function fieldOf(stdout: string, key: string): string {
  for (const line of stdout.split('\n')) {
    const at = line.indexOf(':');
    if (at < 0) continue;
    if (line.slice(0, at).trim() !== key) continue;
    return line.slice(at + 1).trim();
  }
  return '';
}

/**
 * Absolute paths from a receipt, DEEPEST FIRST.
 *
 * Deepest-first so a directory is only ever removed after its contents, which is
 * what lets the removal use a non-recursive delete and therefore never take
 * something the receipt did not list. A recursive delete on a receipt-listed
 * DIRECTORY would remove files a user put inside it.
 *
 * ⚠️ THE `..` GUARD IS NOT PARANOIA ABOUT OUR OWN BUILD. `pkgutil --files`
 * output is trusted here only as far as it names paths under the install
 * location; a receipt is a file on the machine being uninstalled, and this code
 * runs as root from an MDM script. A relative path that climbs out of the
 * install location is refused rather than resolved.
 */
export function receiptPaths(receipt: PkgReceipt): string[] {
  const prefix = [receipt.volume, receipt.installLocation].filter((p) => p && p !== '/').join('/');
  const absolute = receipt.relativePaths
    .filter((rel) => !rel.split('/').includes('..'))
    .map((rel) => `/${[prefix, rel].filter(Boolean).join('/')}`.replace(/\/{2,}/g, '/'));
  return absolute.sort((a, b) => b.split('/').length - a.split('/').length || b.localeCompare(a));
}
