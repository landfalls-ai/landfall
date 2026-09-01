// main.ts — the Electron main process (Landfall Edge T025).
//
// This half is the REPLACEABLE one. `contracts/panel-daemon-ipc.md` says it
// plainly: the daemon is load-bearing, the panel is not, and quitting or
// crashing this process must leave capture, the local mirror, the control-plane
// connection and any live ACP pipe completely untouched (FR-040, SC-012, US5
// AC6). Everything below follows from that: this file owns a window, a tray icon
// and a socket client, and owns no state the investigator would miss.
//
// THE WINDOW OPTIONS ARE T004'S SPIKE RESULT, NOT A GUESS.
// `test/spikes/panel-nonactivating/RESULT.md` records PASS 4/4 on macOS 26.6.2 /
// Electron 44 / arm64, and the load-bearing measurement is claim 2a: `show()` —
// the case where a plain `BrowserWindow` activates its application — did NOT
// steal focus. The frontmost process, sampled through System Events, was
// unchanged while the window reported `visible=true, focused=false`. That is
// what `type: 'panel'` buys (macOS's `NSWindowStyleMaskNonactivatingPanel`), and
// it is the entire reason an investigator can be shown something mid-incident
// without their terminal losing the keystroke they were in the middle of.
//
// `app.dock.hide()` is part of the same result rather than cosmetics: an
// accessory app is what a non-activating panel is FOR, and leaving Edge a
// regular app would make the focus behaviour pass for the wrong reason.
import { join } from 'node:path';

import { app, BrowserWindow, ipcMain, screen, shell, Tray } from 'electron';

import { LIFECYCLE_VERBS, READ_VERBS, WRITE_VERBS } from '../daemon/ipc/protocol';
import { socketPathFor } from '../daemon/ipc/socket-path';
import { DaemonRpcClient, DaemonUnavailableError } from './rpc-client';

/** Panel geometry. A narrow column pinned to the top-right work area — the
 * shape `libs/warroom-ui`'s narrow-layout pass (T015c) is written against. */
export const PANEL_WIDTH = 380;
export const PANEL_MARGIN = 16;

let panel: BrowserWindow | undefined;
let tray: Tray | undefined;

/**
 * Create the panel window.
 *
 * Exported and pure-ish so the options can be asserted without launching a
 * window server: `test/panel-window-options.spec.ts` checks the three properties
 * T004 verified, so a later edit that drops `type: 'panel'` fails a test rather
 * than silently turning Edge into an app that steals focus during an incident.
 */
export function panelWindowOptions(
  workArea: { x: number; y: number; width: number; height: number },
): Electron.BrowserWindowConstructorOptions {
  return {
    // NSWindowStyleMaskNonactivatingPanel. Verified by T004, and the single
    // most important option in this file.
    type: 'panel',
    frame: false,
    show: false,
    width: PANEL_WIDTH,
    height: workArea.height - PANEL_MARGIN * 2,
    x: workArea.x + workArea.width - PANEL_WIDTH - PANEL_MARGIN,
    y: workArea.y + PANEL_MARGIN,
    resizable: true,
    skipTaskbar: true,
    webPreferences: {
      // The renderer runs `libs/warroom-ui`, which renders untrusted incident
      // content — teammate text, agent output, artifact names. Node integration
      // there would make a prompt-injection payload a code-execution payload.
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // electron.vite.config.ts's preload entry is `src/panel/preload.ts` with
      // no explicit output name, so Vite's lib mode names the built file after
      // the source basename: `dist/preload/preload.js`, not `index.js`. That
      // wrong filename is why the contextBridge never actually attached —
      // Electron silently no-ops loading a nonexistent preload script, so the
      // renderer always saw the 'no-bridge' state regardless of whether the
      // daemon was actually reachable. Found by actually launching the built
      // app and seeing every load report "no bridge to the Edge daemon," not
      // by any unit test — none of them load a real BrowserWindow.
      preload: join(__dirname, '..', 'preload', 'preload.js'),
    },
  };
}

function createPanel(): BrowserWindow {
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow(panelWindowOptions(workArea));

  // Both are part of T004 claim 1: float over a full-screen app and join every
  // Space, so an investigator in a full-screen terminal still sees the room.
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setAlwaysOnTop(true, 'screen-saver');

  // A link in incident content opens in the user's browser, never in the panel.
  // A panel that can be navigated is a panel that can be navigated somewhere
  // else by a teammate's pasted URL.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  return win;
}

/** Show without taking focus. `showInactive()` even though T004 proved `show()`
 * is also non-activating for a panel: the weaker call is the one whose contract
 * says what we want, and relying on the stronger one only works while
 * `type: 'panel'` is intact. */
export function revealPanel(): void {
  panel ??= createPanel();
  panel.showInactive();
}

export function hidePanel(): void {
  panel?.hide();
}

/**
 * Forward the renderer's one channel onto the daemon's Unix socket.
 *
 * ⚠️ THE VERB IS CHECKED HERE TOO, against the same closed constants
 * `preload.ts` checks it against. That is not redundancy for its own sake: the
 * preload check protects a well-behaved renderer from a bug, and THIS check is
 * what holds if the renderer is ever compromised by the untrusted incident
 * content it exists to display. A main process that forwarded whatever string
 * arrived would make the preload allow-list decoration.
 *
 * ⚠️ AND THE ERROR IS PASSED THROUGH WITH ITS KIND INTACT. `contracts/
 * panel-daemon-ipc.md` requires the panel distinguish *daemon absent* from
 * *socket unusable* from *control plane unreachable*; flattening the first two
 * into "something went wrong" here would make T055's whole surface
 * unimplementable in the renderer, which cannot see the socket itself.
 */
export function registerRpcBridge(
  client: DaemonRpcClient = new DaemonRpcClient({ socketPath: socketPathFor() }),
): void {
  const allowed = new Set<string>([...READ_VERBS, ...WRITE_VERBS, ...LIFECYCLE_VERBS]);
  ipcMain.handle(
    'landfall-edge:rpc',
    async (_event, verb: string, params: Record<string, unknown>) => {
      if (!allowed.has(verb)) {
        throw new Error(`unknown Landfall Edge verb: ${String(verb)}`);
      }
      try {
        return { ok: true as const, result: await client.call(verb, params ?? {}) };
      } catch (error) {
        if (error instanceof DaemonUnavailableError) {
          return {
            ok: false as const,
            kind: error.kind,
            message: error.message,
          };
        }
        return {
          ok: false as const,
          kind: 'verb-failed' as const,
          message: error instanceof Error ? error.message : 'The daemon could not answer.',
        };
      }
    },
  );
}

/**
 * Wire the app lifecycle.
 *
 * ⚠️ NOT CALLED ON IMPORT. `test/panel-window-options.spec.ts` imports this
 * module to assert the window options, and a module that started an Electron app
 * on import could not be tested at all.
 */
export function bootstrapPanel(): void {
  void app.whenReady().then(() => {
    // Accessory app: no Dock icon, no app-switcher entry. See the header.
    app.dock?.hide();
    registerRpcBridge();
    panel = createPanel();
    void panel.loadFile(join(__dirname, '..', 'renderer', 'index.html'));

    // A tray icon is the only always-present affordance an accessory app has.
    // Built in T054; the placeholder here keeps the reference so the lifecycle
    // is complete rather than half-wired.
    tray ??= undefined;
  });

  // ⚠️ DO NOT QUIT WHEN THE WINDOW CLOSES, and do not quit the DAEMON when this
  // process does. On macOS the default `window-all-closed` handler is already a
  // no-op, but stating it here is the point: closing the panel is a UI gesture,
  // and the investigator's capture, mirror and ACP pipe must survive it.
  app.on('window-all-closed', () => {
    // Intentionally empty — see above.
  });

  app.on('activate', () => {
    if (!panel || panel.isDestroyed()) panel = createPanel();
    revealPanel();
  });
}

/**
 * DEV ONLY: host the daemon in this process so `nx serve edge` is one command.
 *
 * ⚠️ THE SOCKET CONTRACT STAYS IDENTICAL IN BOTH MODES
 * (`contracts/panel-daemon-ipc.md`, "Development convenience, and its
 * boundary"). The panel always speaks JSON-RPC over the Unix socket and never
 * reaches into daemon internals directly, even here — otherwise a bug that only
 * appears across the real process boundary would be masked by the shortcut that
 * exists to make development pleasant. Production always runs two processes,
 * with launchd as the daemon's supervisor.
 *
 * The daemon is loaded with a runtime `require` rather than a static import so
 * this module carries no dependency on it in the production build.
 *
 * That require's path can't be one string constant: source and build have
 * different layouts. ts-jest runs this file from `src/panel/main.ts`, where
 * the daemon is at `src/daemon/main.ts` — `../daemon/main`. But
 * `electron.vite.config.ts` gives the `index` and `daemon` entries the SAME
 * `outDir` (`dist/main/`), so the built daemon lands at `dist/main/daemon.js`
 * — a sibling of this bundled file, `./daemon` — not one directory up. Try
 * both rather than hardcode either; whichever context this runs in, exactly
 * one resolves.
 */
export async function startInProcessDaemonForDev(): Promise<void> {
  if (app.isPackaged) {
    throw new Error(
      'The in-process daemon is a development convenience and must never run in a packaged build: ' +
        'FR-040/SC-012 require the daemon to survive a panel crash, which it cannot do inside the panel.',
    );
  }
  const candidates = ['../daemon/main', './daemon'];
  let daemonModule: typeof import('../daemon/main') | undefined;
  const errors: string[] = [];
  for (const candidate of candidates) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      daemonModule = require(candidate) as typeof import('../daemon/main');
      break;
    } catch (error) {
      errors.push(`${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!daemonModule) {
    throw new Error(`could not locate the daemon module. Tried:\n${errors.join('\n')}`);
  }
  await daemonModule.main();
}

export { tray };
