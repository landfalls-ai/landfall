// updater.ts — in-place updates, only where they can work
// (specs/20260914-090029-edge-desktop-parity, T093; self-install §5).
//
// ⚠️ GATED ON A COMPILE-TIME FACT, NOT A RUNTIME GUESS. `__EDGE_SIGNED__` is
// `true` only in a build `release-edge.yml` compiled with real signing
// credentials (`EDGE_SIGNED` from its `can_sign` output). Squirrel.Mac, which
// electron-updater drives on macOS, refuses to replace a bundle with one that
// is unsigned or signed differently, so an updater in an unsigned build would
// download every release and install none — and show a "checking for
// updates" affordance that can never be true. An unsigned build therefore
// has NO updater and NO updater UI; the docs say "download the new DMG".
//
// ⚠️ AND A FLEET CAN TURN IT OFF. A managed preference (`defaults read
// ai.landfalls.edge UpdatesDisabled`, which an MDM sets through a
// configuration profile in the app's own domain) forces the updater off even
// on a signed build: an MDM that distributes Edge through its own catalog
// must not race an in-app updater for the same bundle.
//
// The decision is a pure function so the matrix is a unit test; the two
// probes (the managed preference, the feed URL from the bundled config) are
// injectable; the one side effect (`startUpdater`) is the only call site of
// electron-updater, which an unsigned build never reaches.
//
// ⚠️ A STATIC IMPORT, ON PURPOSE. The bundle ships no `node_modules`, so a
// runtime `require('electron-updater')` would resolve nothing on a
// responder's machine; a static import is what `electron.vite.config.ts`'s
// `externalizeDeps.exclude` bundles into `dist/main/index.js`. electron-
// updater's `autoUpdater` export is a lazy getter, so importing the module
// constructs nothing until `startUpdater` touches it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { autoUpdater } from 'electron-updater';

declare const __EDGE_SIGNED__: boolean | undefined;

/** The compile-time define, `false` under jest and in any unsigned build. */
export function compiledAsSigned(): boolean {
  return typeof __EDGE_SIGNED__ !== 'undefined' && __EDGE_SIGNED__ === true;
}

export interface UpdaterGate {
  signed: boolean;
  packaged: boolean;
  managedDisabled: boolean;
  feedUrl: string | undefined;
}

export interface UpdaterDecision {
  run: boolean;
  reason: string;
}

export function updaterDecision(gate: UpdaterGate): UpdaterDecision {
  if (!gate.signed) return { run: false, reason: 'unsigned build: update by downloading the new DMG' };
  if (!gate.packaged) return { run: false, reason: 'not a packaged build' };
  if (gate.managedDisabled) return { run: false, reason: 'updates are managed by your organization' };
  if (!gate.feedUrl) return { run: false, reason: 'no update feed in this build' };
  return { run: true, reason: `checking ${gate.feedUrl}` };
}

export const MANAGED_PREFERENCE_DOMAIN = 'ai.landfalls.edge';
export const MANAGED_UPDATES_KEY = 'UpdatesDisabled';

/** `defaults read ai.landfalls.edge UpdatesDisabled`: a managed preference
 * (or a person's own `defaults write`). Absent, unreadable or anything but a
 * truthy value reads as "not disabled". */
export function readManagedUpdatesDisabled(exec: typeof execFileSync = execFileSync): boolean {
  try {
    const raw = String(exec('defaults', ['read', MANAGED_PREFERENCE_DOMAIN, MANAGED_UPDATES_KEY], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 3_000 }))
      .trim()
      .toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'yes';
  } catch {
    return false;
  }
}

/** The feed from the bundled `edge-config.json` (self-install §1): the same
 * file the daemon reads for the control plane, read here for `updateFeed`. */
export function readUpdateFeed(resourcesPath: string | undefined): string | undefined {
  if (!resourcesPath) return undefined;
  const path = join(resourcesPath, 'edge-config.json');
  if (!existsSync(path)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { updateFeed?: unknown };
    return typeof raw.updateFeed === 'string' && /^https:\/\//.test(raw.updateFeed) ? raw.updateFeed : undefined;
  } catch {
    return undefined;
  }
}

/** Six hours: releases are rare, and a background check is not a heartbeat. */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Start electron-updater against the generic feed (`latest-mac.yml` beside
 * the DMG/zip release-edge.yml publishes). Downloads in the background and
 * installs on quit, the way Slack and VS Code do; nothing asks the person
 * anything, and nothing here is reachable from an unsigned build.
 */
export function startUpdater(feedUrl: string, log: (message: string, error?: unknown) => void): () => void {
  autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (error) => log('updater: check failed', error));
  autoUpdater.on('update-downloaded', (info) => log(`updater: ${info.version} downloaded; installs on quit`));
  const check = (): void => {
    autoUpdater.checkForUpdates().catch((error: unknown) => log('updater: check failed', error));
  };
  check();
  const timer = setInterval(check, UPDATE_CHECK_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
