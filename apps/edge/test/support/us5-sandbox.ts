// us5-sandbox.ts — an isolated fake machine for the Phase 7 specs.
//
// ⚠️ EVERY US5 SPEC WRITES TO A HARNESS CONFIG FILE AND RUNS AN UNINSTALLER.
// Without a sandbox one of them would eventually reverse the developer's own
// `~/.claude/settings.json` on the machine running the suite — and the failure
// mode of "the uninstall test worked" is somebody's real hook configuration
// disappearing. So the redirection is not a convenience: no US5 spec may touch a
// path outside the directory this helper hands it.
//
// The seams are the ones `platform.go:80-91` established and `discover.ts`
// ported: `HOME` covers every home-relative probe, and `LANDFALL_TEST_APP_ROOT`
// covers `/Applications`, which has no per-user variable of its own.
// `LANDFALL_TEST_SYSTEM_ROOT` is the same idea for `/Library`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Us5Sandbox {
  root: string;
  home: string;
  /** Stands in for `/Applications`. */
  appRoot: string;
  /** Stands in for the volume root, so the system journal lands inside. */
  systemRoot: string;
  /** Stands in for the running bundle's `Contents/Resources`
   * (`LANDFALL_TEST_RESOURCES_ROOT`; specs/20260914-090029-edge-desktop-parity,
   * T011) — where `buzz-host.ts` looks for the `landfall-edge.sh` shim. */
  resourcesRoot: string;
  /** Stands in for `$PATH`: put a fake executable here to make a harness
   * "installed". */
  binDir: string;
  /** The per-user change journal inside this sandbox. */
  userJournal: string;
  /** Create an executable stub on the sandbox PATH. */
  installBinary(name: string): void;
  /** Create an app bundle directory under the fake `/Applications`. */
  installApp(macAppName: string): void;
  /** Write a file under the sandbox home; parents are created. */
  writeHome(relative: string, contents: string): string;
  cleanup(): void;
}

/**
 * ⚠️ `TMPDIR` IS NOT REDIRECTED and must not be: `socket-path.ts` refuses a
 * socket path over 104 bytes, and macOS's default `$TMPDIR` already produces
 * ~112-byte paths. Nothing here creates a socket, and a helper that moved
 * TMPDIR would change a variable other specs depend on.
 */
export function createUs5Sandbox(): Us5Sandbox {
  const root = mkdtempSync(join(tmpdir(), 'lf-us5-'));
  const home = join(root, 'home');
  const appRoot = join(root, 'Applications');
  const systemRoot = join(root, 'volume');
  const binDir = join(root, 'bin');
  const resourcesRoot = join(root, 'Landfall Edge.app', 'Contents', 'Resources');
  for (const dir of [home, appRoot, systemRoot, binDir, resourcesRoot]) mkdirSync(dir, { recursive: true });

  const saved = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    LANDFALL_TEST_APP_ROOT: process.env.LANDFALL_TEST_APP_ROOT,
    LANDFALL_TEST_SYSTEM_ROOT: process.env.LANDFALL_TEST_SYSTEM_ROOT,
    LANDFALL_TEST_RESOURCES_ROOT: process.env.LANDFALL_TEST_RESOURCES_ROOT,
  };

  process.env.HOME = home;
  // ONLY the sandbox bin. An inherited PATH would make `isOnPath('code')` true
  // on a developer's laptop and false on CI — the same spec measuring two
  // different machines.
  process.env.PATH = binDir;
  process.env.LANDFALL_TEST_APP_ROOT = appRoot;
  process.env.LANDFALL_TEST_SYSTEM_ROOT = systemRoot;
  process.env.LANDFALL_TEST_RESOURCES_ROOT = resourcesRoot;

  return {
    root,
    home,
    appRoot,
    systemRoot,
    resourcesRoot,
    binDir,
    userJournal: join(home, 'Library', 'Application Support', 'Landfall', 'edge-changes.jsonl'),
    installBinary(name: string): void {
      writeFileSync(join(binDir, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    },
    installApp(macAppName: string): void {
      mkdirSync(join(appRoot, `${macAppName}.app`), { recursive: true });
    },
    writeHome(relative: string, contents: string): string {
      const path = join(home, relative);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, contents, 'utf8');
      return path;
    },
    cleanup(): void {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** A `pkgutil` stand-in, so the receipt layer is exercised without a real
 * installed receipt on the machine running the suite. */
export function fakePkgutil(options: {
  installed: boolean;
  volume?: string;
  installLocation?: string;
  files?: string[];
  onForget?: () => void;
}): (argv: string[]) => { status: number; stdout: string; stderr: string } {
  return (argv) => {
    const [bin, verb, ...rest] = argv;
    if (bin !== 'pkgutil') return { status: 127, stdout: '', stderr: 'not pkgutil' };
    if (verb === '--pkg-info') {
      if (!options.installed) return { status: 1, stdout: '', stderr: 'No receipt' };
      return {
        status: 0,
        stdout: [
          `package-id: ${rest[0] ?? ''}`,
          'version: 0.1.0',
          `volume: ${options.volume ?? '/'}`,
          `location: ${options.installLocation ?? ''}`,
        ].join('\n'),
        stderr: '',
      };
    }
    if (verb === '--files') {
      if (!options.installed) return { status: 1, stdout: '', stderr: 'No receipt' };
      return { status: 0, stdout: (options.files ?? []).join('\n'), stderr: '' };
    }
    if (verb === '--forget') {
      options.onForget?.();
      return { status: 0, stdout: '', stderr: '' };
    }
    return { status: 1, stdout: '', stderr: `unhandled ${verb}` };
  };
}
