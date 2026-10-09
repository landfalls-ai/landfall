// preload.ts — the panel's context bridge (Landfall Edge T025).
//
// THE RENDERER RUNS `libs/warroom-ui`, WHICH RENDERS UNTRUSTED CONTENT: a
// teammate's chat message, an agent's output, an artifact's filename. Everything
// this file exposes is therefore a NARROW, NAMED verb — never `ipcRenderer`,
// never `require`, never a generic "invoke anything" bridge. A generic bridge
// would make every prompt-injection payload a code-execution payload, in a
// process whose whole job is to display text somebody else wrote.
//
// THE SURFACE IS THE IPC CONTRACT AND NOTHING MORE
// (`contracts/panel-daemon-ipc.md`). In particular, and asserted by
// `test/panel-surface.spec.ts` rather than left to review:
//
//   - NO VERB RETURNS A TOKEN OR A CREDENTIAL. §6.1.1's original rule, kept. The
//     panel authenticates to the daemon by FILESYSTEM PERMISSION — the `0700`
//     directory — not by holding a secret. A bridge method that handed the
//     renderer a session token would put that token one XSS away from a
//     teammate's message.
//   - NO VERB EXECUTES A COMMAND, SPAWNS A PROCESS, OR WRITES TO A HARNESS'S
//     CONFIGURATION. Those are daemon-internal, journaled operations
//     (`data-model.md` §11), not panel-callable.
//   - NO VERB SUPPLIES AN IDENTITY. `humanActorId` is the daemon's edge-session
//     subject, which is the verified session subject server-side. A vote keyed
//     on an identity the renderer could name is a vote cast as somebody else.
import { contextBridge, ipcRenderer } from 'electron';

import {
  LIFECYCLE_VERBS,
  ORG_VERBS,
  PROXY_VERBS,
  READ_VERBS,
  WRITE_VERBS,
  type EdgeRpcEnvelope,
  type IpcVerb,
} from '../daemon/ipc/protocol';

/** The single channel the renderer may reach. The main process forwards it onto
 * the Unix socket; the renderer never sees a socket, a path or a file
 * descriptor. */
const CHANNEL = 'landfall-edge:rpc';

/** The verbs the renderer may name. A closed list, checked HERE as well as in
 * the daemon: defence in depth is cheap when the list is a constant, and the
 * renderer is the layer most likely to be handed a crafted string. */
const ALLOWED: ReadonlySet<string> = new Set<IpcVerb>([
  ...READ_VERBS,
  ...WRITE_VERBS,
  ...LIFECYCLE_VERBS,
  // specs/20260911-153730-org-signin-dashboard: room-independent, but still
  // panel-only — `ORG_VERBS`'s own doc comment in protocol.ts.
  ...ORG_VERBS,
  // specs/20260914-090029-edge-desktop-parity: `api.request`, the proxy the
  // shared war-room surface makes every HTTP call through. The daemon
  // supplies origin and bearer; this bridge forwards `(method, path, body)`
  // and receives status/body — `PROXY_VERBS`'s own doc comment.
  ...PROXY_VERBS,
]);

export interface EdgeBridge {
  /**
   * Call one daemon verb. Rejects an unknown verb locally rather than
   * forwarding it, so a crafted method name never reaches the socket.
   *
   * Resolves with an {@link EdgeRpcEnvelope} rather than throwing on a daemon
   * failure — see that type for why the renderer needs the three states apart.
   */
  call<T = unknown>(
    verb: IpcVerb,
    params?: Record<string, unknown>,
    options?: { timeoutMs?: number },
  ): Promise<EdgeRpcEnvelope<T>>;
  /** The verbs this build exposes, so the UI can degrade rather than guess. */
  verbs(): readonly string[];
}

const bridge: EdgeBridge = {
  async call<T>(verb: IpcVerb, params?: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<EdgeRpcEnvelope<T>> {
    if (!ALLOWED.has(verb)) {
      throw new Error(`unknown Landfall Edge verb: ${String(verb)}`);
    }
    // Structured-cloneable params only. Anything else throws in `invoke`, which
    // is the correct outcome: a function or a proxy crossing this boundary would
    // be a capability leak. `timeoutMs` (T034) is the one option: a number the
    // main process clamps, for the `room.events` long-poll.
    const timeoutMs = typeof options?.timeoutMs === 'number' ? options.timeoutMs : undefined;
    return (await ipcRenderer.invoke(CHANNEL, verb, params ?? {}, timeoutMs === undefined ? {} : { timeoutMs })) as EdgeRpcEnvelope<T>;
  },
  verbs() {
    return [...ALLOWED];
  },
};

contextBridge.exposeInMainWorld('landfallEdge', bridge);

/**
 * Settings (specs/20260911-153730-org-signin-dashboard, T043/T044) — a
 * SEPARATE bridge object, deliberately not routed through `landfallEdge
 * .call`. Settings never cross the daemon's Unix socket at all: `settings
 * .json` and `app.setLoginItemSettings` are Electron `app` APIs the panel's
 * own main process handles directly (see `protocol.ts`'s `IPC_VERBS` doc
 * comment for why the headless daemon structurally cannot). Still narrow
 * and named, same discipline as `landfallEdge` — three methods (`remove`
 * since T092), no generic `invoke`.
 */
export interface AppSettings {
  launchAtLogin: boolean;
}

export interface EdgeSettingsBridge {
  get(): Promise<AppSettings>;
  set(next: Partial<AppSettings>): Promise<AppSettings>;
  /**
   * Settings → Remove Landfall Edge… (specs/20260914-090029-edge-desktop-
   * parity, T092; self-install §4). Runs the bundled uninstaller
   * (`uninstall.js`, the same program `landfall-edge-uninstall` is a symlink
   * to) as this user, and returns its report. `dryRun` lists what WOULD go,
   * for the confirmation sheet. The one argument is a boolean; the script
   * path and its argv are the main process's.
   */
  remove(options: { dryRun: boolean }): Promise<UninstallReport>;
}

/** `src/uninstall/report.ts`'s JSON, declared rather than imported for the
 * reason `AppSettings` is: the preload is a separate bundle. */
export interface UninstallReport {
  version: 1;
  ok: boolean;
  exitCode: 0 | 1;
  outcomes: Array<{ displayName: string; status: string; detail?: string; path?: string; removedEntries?: number }>;
}

const settingsBridge: EdgeSettingsBridge = {
  get: () => ipcRenderer.invoke('landfall-edge:settings-get') as Promise<AppSettings>,
  set: (next) => ipcRenderer.invoke('landfall-edge:settings-set', next) as Promise<AppSettings>,
  remove: (options) => ipcRenderer.invoke('landfall-edge:remove', { dryRun: options?.dryRun === true }) as Promise<UninstallReport>,
};

contextBridge.exposeInMainWorld('landfallEdgeSettings', settingsBridge);

export { CHANNEL as EDGE_RPC_CHANNEL, ALLOWED as EDGE_ALLOWED_VERBS };

/**
 * Navigation (specs/20260914-090029-edge-desktop-parity, T052;
 * panel-navigation §3/§4) — a THIRD bridge, as narrow as the other two:
 * exactly `onNavigate(cb)` (the application menu, a `⌘n` shortcut or a
 * notification click asks the renderer to go somewhere) and `report(page)`
 * (the renderer says where it is, so the menu can enable/disable items).
 * Nothing here reaches the daemon; both channels are main-process-only.
 * The destination payload is data the renderer validates
 * (`navigation.ts`'s `destinationFromRoute` shape), never a callback.
 */
export interface EdgeNavBridge {
  onNavigate(cb: (dest: unknown) => void): () => void;
  report(report: { page: string; admin: boolean; signedIn: boolean; canGoBack: boolean }): void;
}

const navBridge: EdgeNavBridge = {
  onNavigate(cb) {
    const listener = (_event: unknown, dest: unknown): void => cb(dest);
    ipcRenderer.on('landfall-edge:navigate', listener);
    return () => ipcRenderer.removeListener('landfall-edge:navigate', listener);
  },
  report(report) {
    ipcRenderer.send('landfall-edge:page', {
      page: String(report.page),
      admin: Boolean(report.admin),
      signedIn: Boolean(report.signedIn),
      canGoBack: Boolean(report.canGoBack),
    });
  },
};

contextBridge.exposeInMainWorld('landfallEdgeNav', navBridge);
