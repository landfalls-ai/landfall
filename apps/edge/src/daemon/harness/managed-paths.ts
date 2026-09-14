// managed-paths.ts — where Edge's one-click install puts the `landfall` CLI
// (specs/20260914-090029-edge-desktop-parity, T086/T087; self-install §3).
//
// Its own module, with no `child_process` and no network, because
// `discover.ts` reads these paths and `us5-harness-fallback.spec.ts` asserts
// discovery's source stays free of anything that spawns: the install lives in
// `cli-install.ts`, the address of what it installed lives here.
import { homedir } from 'node:os';
import { join } from 'node:path';

export const EDGE_APP_SUPPORT_DIR = 'ai.landfalls.edge';

/** `~/Library/Application Support/ai.landfalls.edge` — user-owned, no
 * privilege, removed whole by the user-mode uninstall layer (T091). */
export function edgeAppSupportDir(home: string = process.env.HOME || homedir()): string {
  return join(home, 'Library', 'Application Support', EDGE_APP_SUPPORT_DIR);
}

export function managedCliDir(home?: string): string {
  return join(edgeAppSupportDir(home), 'bin');
}

export function managedCliPath(home?: string): string {
  return join(managedCliDir(home), 'landfall');
}

/** The version Edge placed, beside the binary: `landfall --version` is not
 * yet a real command (CLAUDE.md records the follow-up), so the record of what
 * was installed is Edge's, written at install time. */
export function managedCliVersionPath(home?: string): string {
  return join(managedCliDir(home), 'landfall.version');
}
