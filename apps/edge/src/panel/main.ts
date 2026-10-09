// main.ts — the Electron main process (Landfall Edge T025).
//
// This half is the REPLACEABLE one. `contracts/panel-daemon-ipc.md` says it
// plainly: the daemon is load-bearing, the panel is not, and quitting or
// crashing this process must leave capture, the local mirror, the control-plane
// connection and any live ACP pipe completely untouched (FR-040, SC-012, US5
// AC6). Everything below follows from that: this file owns a window, a tray icon
// and a socket client, and owns no state the investigator would miss.
//
// ⚠️ CORRECTION (2026-09-11, operator directive, made WITH the tradeoff stated
// up front): the window is a NORMAL, ACTIVATING, NATIVELY-FRAMED, DOCK-VISIBLE
// application window — draggable by its real title bar, with real traffic
// lights (close/minimize/zoom), a Dock icon, and a normal default size and
// position rather than a narrow column pinned to a screen edge. This is a
// deliberate reversal of T004's finding, not an oversight of it: `test/spikes/
// panel-nonactivating/RESULT.md` (PASS 4/4 on macOS 26.6.2 / Electron 44 /
// arm64) measured that a non-activating, accessory-app panel does NOT steal
// focus from the terminal when shown mid-incident, and does NOT appear in the
// Dock — and both guarantees are genuinely gone now. Showing the window again
// WILL bring it to the front the normal way a window does, and it WILL get a
// Dock tile like any other application, matching what real Electron apps
// (Slack, Buzz, VS Code) do — see this session's research: `BrowserWindow`'s
// own default is an 800×600, centered, non-accessory window, and every
// mature app overrides that upward rather than narrower. The operator was
// told the T004 tradeoff in exactly those terms and chose it anyway, so this
// file no longer claims the no-focus-steal or no-Dock-tile properties T004
// proved; anything that still needs either has to re-earn it, not assume it
// from this window's shape.
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, screen, shell, Tray } from 'electron';
import type { MenuItemConstructorOptions } from 'electron';

import { LIFECYCLE_VERBS, ORG_VERBS, PROXY_VERBS, READ_VERBS, WRITE_VERBS } from '../daemon/ipc/protocol';
import { socketPathFor } from '../daemon/ipc/socket-path';
import { DaemonRpcClient, DaemonUnavailableError } from './rpc-client';
import { applicationMenuTemplate, type MenuState } from './app-menu';
import { INITIAL_ATTENTION_STATE, reduceAttention, type AttentionState } from './attention-surface';
import type { Attention } from '../daemon/ipc/protocol';
import type { Destination } from './ui/navigation';
import { selfRegisterLaunchAgentIfNeeded } from './self-register';
import { compiledAsSigned, readManagedUpdatesDisabled, readUpdateFeed, startUpdater, updaterDecision } from './updater';

/** A regular app's default size — not a narrow column. `apps/web` renders the
 * same `@landfall/warroom-ui` components at full width already (`App.tsx`'s
 * own header: "the war-room React surface is reused... written for
 * `apps/web`'s multi-pane layout"); the panel's narrow CSS was always the
 * special case, not the components' native shape. ~1160×800 is inside the
 * range this session's research found mature Electron apps converge on for a
 * primary window (Electron's own unadorned default is 800×600, and every
 * real product goes wider, not narrower, from there). */
export const DEFAULT_WINDOW_WIDTH = 1160;
export const DEFAULT_WINDOW_HEIGHT = 800;

let panel: BrowserWindow | undefined;
let tray: Tray | undefined;

/** Where this window's last size/position is remembered — `app.getPath
 * ('userData')`, Electron's own per-app preferences directory, because this
 * is a per-machine UI preference, not incident data (that stays in the
 * daemon's encrypted mirror, an entirely different store for an entirely
 * different reason). A regular app is expected to reopen where you left it,
 * the same as every other window on the system — `electron-window-state`
 * (and every mature Electron app's own equivalent) treats this as standard,
 * not optional polish. */
function windowStatePath(): string {
  return join(app.getPath('userData'), 'window-state.json');
}

interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Read the saved bounds, but only if they still land on a REAL, currently
 * connected display. A monitor that was unplugged since the last launch is
 * the classic way a naively-restored window opens off-screen, permanently
 * unreachable without a keyboard shortcut nobody remembers — worse than
 * falling back to the centered default, which is always recoverable.
 */
function loadWindowState(): WindowBounds | undefined {
  try {
    const raw = JSON.parse(readFileSync(windowStatePath(), 'utf8')) as Partial<WindowBounds>;
    if (
      typeof raw.x !== 'number' ||
      typeof raw.y !== 'number' ||
      typeof raw.width !== 'number' ||
      typeof raw.height !== 'number'
    ) {
      return undefined;
    }
    const bounds = raw as WindowBounds;
    const onARealDisplay = screen
      .getAllDisplays()
      .some(
        (d) =>
          bounds.x < d.workArea.x + d.workArea.width &&
          bounds.x + bounds.width > d.workArea.x &&
          bounds.y < d.workArea.y + d.workArea.height &&
          bounds.y + bounds.height > d.workArea.y,
      );
    return onARealDisplay ? bounds : undefined;
  } catch {
    return undefined; // No file yet (first launch), or it's corrupt — either way, use the default.
  }
}

function saveWindowState(bounds: WindowBounds): void {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(windowStatePath(), JSON.stringify(bounds));
  } catch {
    // Fail soft: worst case the window opens centered next time instead of
    // where it was left, which is the same outcome a first launch already has.
  }
}

/**
 * `settings.json` (specs/20260911-153730-org-signin-dashboard, T043,
 * data-model.md §5) — the first true user-facing settings store in this
 * panel, deliberately matching `windowStatePath()`'s pattern EXACTLY rather
 * than adding a settings library (research.md R7): same directory
 * (`app.getPath('userData')`), same `mkdirSync` + `writeFileSync`, same
 * fail-soft-on-read posture. Lives in the PANEL process, never the daemon —
 * see `protocol.ts`'s `IPC_VERBS` doc comment for why this crosses no
 * socket at all.
 */
function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json');
}

export interface AppSettings {
  launchAtLogin: boolean;
}

const DEFAULT_SETTINGS: AppSettings = { launchAtLogin: false };

function readSettings(): AppSettings {
  try {
    const raw = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<AppSettings>;
    return { launchAtLogin: typeof raw.launchAtLogin === 'boolean' ? raw.launchAtLogin : DEFAULT_SETTINGS.launchAtLogin };
  } catch {
    // No file yet (first launch), or it's corrupt — either way, the honest
    // default (never silently opt a user into a login item).
    return DEFAULT_SETTINGS;
  }
}

function writeSettings(settings: AppSettings): void {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(settingsPath(), JSON.stringify(settings));
  } catch {
    // Fail soft, same direction as saveWindowState — a failed write leaves
    // the OLD settings.json (or the default) in place rather than throwing
    // past the renderer's toggle click.
  }
}

function defaultCenteredBounds(): WindowBounds {
  const { workArea } = screen.getPrimaryDisplay();
  const width = Math.min(DEFAULT_WINDOW_WIDTH, workArea.width);
  const height = Math.min(DEFAULT_WINDOW_HEIGHT, workArea.height);
  return {
    width,
    height,
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
  };
}

/**
 * Create the panel window.
 *
 * Exported and pure-ish so the options can be asserted without launching a
 * window server: `test/panel-surface.spec.ts` checks these properties, so a
 * later edit changes them only on purpose — same reason the test existed when
 * these asserted the opposite (T004's `type: 'panel'` / `frame: false`,
 * `skipTaskbar: true`); only what the test protects changed, not the
 * principle.
 */
export function panelWindowOptions(bounds: WindowBounds): Electron.BrowserWindowConstructorOptions {
  return {
    // Standard, activating, natively-framed, Dock-visible window — see this
    // file's header for why that is now deliberate rather than the thing
    // T004 ruled out.
    frame: true,
    show: false,
    ...bounds,
    resizable: true,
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
  const win = new BrowserWindow(panelWindowOptions(loadWindowState() ?? defaultCenteredBounds()));

  // Remember where this window ends up, the same way any other regular
  // application's window does. Debounced: `resize`/`move` fire continuously
  // while a person is actively dragging, and writing a file on every pixel
  // would be both wasteful and the kind of thing that shows up as disk
  // activity in an Activity Monitor complaint.
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleSave = (): void => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (win.isDestroyed()) return;
      const [width, height] = win.getSize();
      const [x, y] = win.getPosition();
      saveWindowState({ x, y, width, height });
    }, 500);
  };
  win.on('resize', scheduleSave);
  win.on('move', scheduleSave);

  // The native red button HIDES rather than destroys the window. This is the
  // one place the FR-040/SC-012 guarantee still applies even after the header
  // note above: closing the panel is a UI gesture, and it must not look like
  // quitting Edge (which is a real menu item now, in the tray's context menu,
  // and does something else — `app.quit()`, in `createTray`). A person who
  // clicks the red button almost certainly means "get this off my screen," not
  // "stop guarding my agent" — the tray icon is what brings it back.
  win.on('close', (event) => {
    event.preventDefault();
    win.hide();
  });

  // A link in incident content opens in the user's browser, never in the panel.
  // A panel that can be navigated is a panel that can be navigated somewhere
  // else by a teammate's pasted URL.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  return win;
}

/**
 * Show the panel, bringing it to the front the normal way a window does.
 *
 * Used to be `showInactive()` — deliberately, to avoid taking focus (T004).
 * That reason is gone (see this file's header); `show()` is the literal ask
 * now: a window that behaves like a normal window when you bring it back,
 * traffic lights included.
 */
export function revealPanel(): void {
  if (!panel || panel.isDestroyed()) panel = createPanel();
  panel.show();
}

export function hidePanel(): void {
  panel?.hide();
}

function toggleReveal(): void {
  if (panel && !panel.isDestroyed() && panel.isVisible()) {
    hidePanel();
  } else {
    revealPanel();
  }
}

/**
 * The Beacon mascot, 44×44 (@2x of a 22×22-point menu-bar icon), the same
 * artwork as `build/icon.icns` and every favicon in the repo — reused rather
 * than a placeholder glyph, per operator directive (2026-09-11: "should be
 * beacon just like buzz has its icon"), so Edge reads as the same product in
 * the menu bar as it does in Finder and the Dock. Embedded rather than shipped
 * as a packaged asset for the same reason the earlier placeholder was:
 * `apps/edge/build/tray/tray@2x.png` is the same bytes, kept in the repo so
 * the icon can be regenerated (`sips -z 44 44 apps/web/public/icon-512.png`)
 * if the brand mark ever changes, but this build does not read that file at
 * runtime — `nativeImage.createFromBuffer` needs nothing from the package
 * layout at all, and after today's `edge:package:mac` fixes were the fourth
 * previously-untested packaging path to break on first real use, a fifth new
 * one (wiring an icon through `extraResources`) was not worth the risk.
 * `scaleFactor: 2` tells Electron this is the @2x representation. NOT a
 * template image on purpose — Beacon is a full-color mark, not a monochrome
 * symbol, and forcing template mode would discard every color down to a
 * single-tone silhouette.
 */
const TRAY_ICON_2X_PNG_BASE64 =
  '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';

/**
 * The tray icon: T054, previously left as an unwired placeholder (`tray ??=
 * undefined`, see `bootstrapPanel`'s history). It is what the header comment
 * above calls "the only always-present affordance an accessory app has" — an
 * `LSUIElement` app has no Dock icon and no window-menu entry, so before this
 * there was no way to bring the panel back once hidden, and — the bug this
 * was found from — no way to dismiss it at all: `hidePanel()` existed and was
 * never called from anywhere.
 *
 * Left-click toggles the panel (the common single-click menu-bar convention);
 * right-click (`Tray`'s `setContextMenu`, shown on either click on macOS)
 * offers the same toggle plus Quit, spelled out rather than assumed.
 */
function createTray(): Tray {
  const image = nativeImage.createFromBuffer(Buffer.from(TRAY_ICON_2X_PNG_BASE64, 'base64'), {
    scaleFactor: 2,
  });
  const t = new Tray(image);
  t.setToolTip('Landfall Edge');
  t.on('click', toggleReveal);
  t.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show/Hide Landfall Edge', click: toggleReveal },
      { type: 'separator' },
      // Quits only THIS process — the panel. `window-all-closed` below already
      // establishes that closing the window must not touch the daemon; a Quit
      // menu item that somehow stopped capture, the mirror or a live ACP pipe
      // would violate the same FR-040/SC-012 guarantee for a different gesture.
      // The daemon is a separate OS process launchd supervises independently.
      { label: 'Quit Landfall Edge', click: () => app.quit() },
    ]),
  );
  return t;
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
  const allowed = new Set<string>([...READ_VERBS, ...WRITE_VERBS, ...LIFECYCLE_VERBS, ...ORG_VERBS, ...PROXY_VERBS]);
  ipcMain.handle(
    'landfall-edge:rpc',
    async (_event, verb: string, params: Record<string, unknown>, options?: { timeoutMs?: unknown }) => {
      if (!allowed.has(verb)) {
        throw new Error(`unknown Landfall Edge verb: ${String(verb)}`);
      }
      // T034: the renderer may ask for a longer wait (the `room.events`
      // long-poll); `DaemonRpcClient` clamps it to its own ceiling.
      const timeoutMs = typeof options?.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) ? options.timeoutMs : undefined;
      try {
        return { ok: true as const, result: await client.call(verb, params ?? {}, timeoutMs === undefined ? {} : { timeoutMs }) };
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
 * Settings (T043/T044) — a genuinely SEPARATE preload channel from
 * `landfall-edge:rpc`, never crossing the socket to the daemon (see
 * `protocol.ts`'s `IPC_VERBS` doc comment for why). `settings-set` writes
 * `settings.json` and calls `app.setLoginItemSettings` in the SAME
 * operation, so the persisted file and the OS's actual login item can never
 * disagree with each other.
 */
export function registerSettingsBridge(): void {
  ipcMain.handle('landfall-edge:settings-get', () => readSettings());
  ipcMain.handle('landfall-edge:settings-set', (_event, next: Partial<AppSettings>) => {
    const settings: AppSettings = {
      launchAtLogin: typeof next?.launchAtLogin === 'boolean' ? next.launchAtLogin : DEFAULT_SETTINGS.launchAtLogin,
    };
    writeSettings(settings);
    try {
      app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin });
    } catch {
      // Fail soft, same direction as `saveWindowState` — the preference is
      // still recorded even if the OS refuses the login-item change (an
      // unusual permission setup); the toggle's displayed state should
      // reflect `settings.json`, not throw.
    }
    return settings;
  });
  // Settings → Remove Landfall Edge… (specs/20260914-090029-edge-desktop-
  // parity, T092; self-install §4). The renderer supplies ONE boolean; the
  // program, its path and its argv are decided here.
  ipcMain.handle('landfall-edge:remove', (_event, options: { dryRun?: unknown } | undefined) =>
    runBundledUninstaller(options?.dryRun === true),
  );
}

/**
 * Run the bundled uninstaller (`dist/main/uninstall.js`, shipped with its
 * sibling chunks as `Contents/Resources/main/` — the same program the
 * `landfall-edge-uninstall` symlink points at) as this user, with `--json`,
 * and hand back its report. The app's own binary runs it as Node, so a
 * responder's machine needs no Node for this either. The bundle itself is
 * not removed by the uninstaller (it is where this process runs from); the
 * sheet says to move the app to the Trash afterwards.
 */
export function runBundledUninstaller(dryRun: boolean): Promise<unknown> {
  const script = app.isPackaged ? join(process.resourcesPath, 'main', 'uninstall.js') : join(__dirname, 'uninstall.js');
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [script, '--json', ...(dryRun ? ['--dry-run'] : [])],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 60_000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        // The uninstaller exits 1 when something FAILED and still prints its
        // report; the report is the answer either way.
        try {
          resolve(JSON.parse(String(stdout)));
        } catch {
          reject(error ?? new Error('the uninstaller printed no report'));
        }
      },
    );
  });
}

// ── Navigation bridge, application menu, attention surface ────────────────
// (specs/20260914-090029-edge-desktop-parity, T052/T053/T057; panel-navigation
// §3/§4.) The menu is DATA (`app-menu.ts`) rebuilt from the renderer's last
// page report; a menu item or a notification click reaches the renderer as a
// `Destination` over `landfall-edge:navigate`; the badge and notifications
// come from a reducer (`attention-surface.ts`) over the daemon's `attention`.

let pageReport: Omit<MenuState, 'dev'> = { page: 'home', admin: false, signedIn: false, canGoBack: false };

/** Ask the renderer to go somewhere. Reveals the panel first: a notification
 * click on a hidden window must show it, not navigate it in the dark. */
export function sendNavigate(dest: Destination | { page: 'back' }): void {
  revealPanel();
  if (panel && !panel.isDestroyed()) panel.webContents.send('landfall-edge:navigate', dest);
}

export function installApplicationMenu(): void {
  const template = applicationMenuTemplate(
    { ...pageReport, dev: !app.isPackaged },
    {
      navigate: (dest) => sendNavigate(dest),
      back: () => sendNavigate({ page: 'back' }),
      openExternal: (url) => void shell.openExternal(url),
    },
  ) as MenuItemConstructorOptions[];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

export function registerNavBridge(): void {
  ipcMain.on('landfall-edge:page', (_event, report: Partial<Omit<MenuState, 'dev'>> | undefined) => {
    pageReport = {
      page: typeof report?.page === 'string' ? report.page : 'home',
      admin: Boolean(report?.admin),
      signedIn: Boolean(report?.signedIn),
      canGoBack: Boolean(report?.canGoBack),
    };
    installApplicationMenu();
  });
}

export const ATTENTION_POLL_MS = 5_000;

/**
 * Poll `attention` and apply the reducer: badge on the Dock icon, one
 * notification per newly waiting vote, click → that incident's Context tab.
 * `unref()`'d: the surface must never be the reason the panel process stays
 * alive after the window is gone.
 */
export function startAttentionSurface(
  client: DaemonRpcClient = new DaemonRpcClient({ socketPath: socketPathFor() }),
): NodeJS.Timeout {
  let state: AttentionState = INITIAL_ATTENTION_STATE;
  const tick = async (): Promise<void> => {
    let attention: Attention;
    try {
      attention = await client.call<Attention>('attention', {});
    } catch {
      // Daemon absent or busy: leave the badge as it was; the next tick tries again.
      return;
    }
    const effects = reduceAttention(state, attention, (id) => attention.votesWaiting.find((v) => v.incidentId === id)?.displayId);
    state = effects.next;
    if (effects.badgeChanged) app.dock?.setBadge(effects.badge);
    if (!Notification.isSupported()) return;
    for (const n of effects.notifications) {
      const notification = new Notification({ title: n.title, body: n.body });
      notification.on('click', () => sendNavigate({ page: 'incident', slug: n.slug, incidentId: n.incidentId, tab: 'context' }));
      notification.show();
    }
  };
  const timer = setInterval(() => void tick(), ATTENTION_POLL_MS);
  timer.unref?.();
  void tick();
  return timer;
}

/**
 * Wire the app lifecycle.
 *
 * ⚠️ NOT CALLED ON IMPORT. `test/panel-window-options.spec.ts` imports this
 * module to assert the window options, and a module that started an Electron app
 * on import could not be tested at all.
 */
export function bootstrapPanel(): void {
  // The app menu's first item and the About/Hide/Quit roles read `app.name`,
  // which Electron takes from package.json's `name` ("edge") unless told
  // otherwise — seen live as "About edge" / "Quit edge" (2026-09-14, T061).
  // The bundle's display name is electron-builder's `productName`; say the
  // same thing here.
  app.setName('Landfall Edge');
  void app.whenReady().then(() => {
    // ⚠️ FIRST, BEFORE `registerRpcBridge()` COMPUTES A SOCKET PATH FROM IT.
    // `app.isPackaged` only — dev (`nx run edge:serve`) already has a
    // meaningful cwd (`apps/edge`, that target's own `cwd` option) and must
    // keep it untouched. Mirrors `daemon/main.ts`'s own `main()` fix, and for
    // the same found-live reason (2026-09-11, chasing "I clicked Install on
    // Claude Code, nothing happened"): `socketPathFor()`'s default hashes
    // `process.cwd()`, and a packaged, Finder/LaunchServices-launched app has
    // no more a meaningful cwd than launchd gives the daemon (both default to
    // `/`). The two processes MUST agree on this directory — it is what the
    // socket path is hashed from — so this fix cannot live in only one of
    // them; the daemon-side comment has the full account of why `homedir()`
    // is the right value for both.
    if (app.isPackaged) {
      try {
        process.chdir(homedir());
      } catch {
        // Fail soft: a chdir failure here must not block the panel from
        // opening — the whole point of a menu-bar-adjacent app is that it
        // opens. Worst case, this run falls back to today's (wrong, but not
        // crashing) `/`-based socket path, same as before this fix existed.
      }
    }

    // A DMG-dragged install has no postinstall script (`self-register.ts`'s
    // own header explains why that means the daemon's LaunchAgent needs to
    // come from somewhere). `app.isPackaged` only — a dev `nx serve` has no
    // real app bundle to point a LaunchAgent at, and would just register one
    // pointing at a throwaway dev build. Never awaited: a slow or broken
    // `~/Library` must not delay the panel opening.
    if (app.isPackaged) {
      selfRegisterLaunchAgentIfNeeded({
        appExecutablePath: process.execPath,
        daemonScriptPath: join(process.resourcesPath, 'app.asar', 'dist', 'main', 'daemon.js'),
      });
    }

    registerRpcBridge();
    registerSettingsBridge();
    registerNavBridge();
    installApplicationMenu();
    startAttentionSurface();
    panel = createPanel();
    // ⚠️ SHOW IT. `createPanel`'s options set `show: false` (avoids a blank
    // flash while the renderer loads), and the ONLY other place anything
    // called `revealPanel()` was `app.on('activate', ...)` below — which
    // fires when an ALREADY-RUNNING app is reactivated (a Dock click, now
    // that there is a Dock icon to click), not reliably on a first cold
    // launch. Found live (2026-09-11): a fresh `open`-launched install
    // created the window,
    // loaded it, spun up its renderer/GPU processes — and never showed it.
    // `ps` said the app was running; Accessibility said it had zero windows.
    // `ready-to-show` is the renderer's first-paint signal, so this shows the
    // real content rather than a blank frame.
    panel.once('ready-to-show', () => revealPanel());
    void panel.loadFile(join(__dirname, '..', 'renderer', 'index.html'));

    // The tray icon is a quick-access shortcut alongside the Dock icon now
    // (T054), the way Todoist or Fantastical offer both, rather than the
    // ONLY affordance an accessory app had — but it is still real, and it
    // is still built the same way: see `createTray`'s own note on why it
    // matters that this is wired at all, not just what it does.
    tray ??= createTray();

    // T093 (self-install §5): in-place updates only where they can work — a
    // build compiled as signed, packaged, not managed off, with a feed. The
    // decision is logged either way so a machine with no updater says why.
    const decision = updaterDecision({
      signed: compiledAsSigned(),
      packaged: app.isPackaged,
      managedDisabled: readManagedUpdatesDisabled(),
      feedUrl: readUpdateFeed(app.isPackaged ? process.resourcesPath : undefined),
    });
    process.stderr.write(`[landfall-edge panel] updater: ${decision.run ? 'on' : 'off'} (${decision.reason})\n`);
    if (decision.run) {
      startUpdater(readUpdateFeed(process.resourcesPath)!, (message, error) =>
        process.stderr.write(`[landfall-edge panel] ${message}${error ? `: ${String(error)}` : ''}\n`),
      );
    }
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
