// daemon.ts — the renderer's view of the daemon (Landfall Edge T050/T053/T055).
//
// ⚠️ THIS IS THE ONLY WAY THE PANEL LEARNS ANYTHING. It calls the five read
// verbs over the preload bridge and nothing else — no `fetch`, no socket, no
// token. Two separate rules meet here and both point the same way:
//
//   • Appendix A6: every read is served from the LOCAL MIRROR, never the
//     network. The daemon is the only process with a control-plane connection.
//   • `contracts/panel-daemon-ipc.md`: no verb returns a token or a credential.
//     The panel authenticates to the daemon by FILESYSTEM PERMISSION — the
//     `0700` run directory — not by holding a secret. It could not fetch from
//     the control plane even if it wanted to, and that is the design.
//
// The renderer's CSP (`index.html`) makes the same statement to the browser
// engine: `connect-src 'none'`.
import type {
  Aged,
  AgedOrg,
  AttachHostStatus,
  ComponentStatus,
  EdgeRpcEnvelope,
  InstallableComponent,
  IpcVerb,
  StatusResult,
  WriteAck,
} from '../../daemon/ipc/protocol';
import type { DiscoveredHarness } from '../../daemon/harness/discover';
import type { CliDaemonRooms } from '../../daemon/cli-daemon';

/** The bridge `preload.ts` exposes. Declared rather than imported: importing
 * `preload.ts` would execute `contextBridge.exposeInMainWorld` at module scope,
 * which only exists inside a real Electron renderer. */
export interface EdgeBridgeApi {
  call<T = unknown>(
    verb: IpcVerb,
    params?: Record<string, unknown>,
    /** T034: a longer wait for the `room.events` long-poll; clamped in main. */
    options?: { timeoutMs?: number },
  ): Promise<EdgeRpcEnvelope<T>>;
  verbs(): readonly string[];
}

/** The settings bridge `preload.ts` exposes — deliberately separate from
 * `EdgeBridgeApi` above, since it never crosses the daemon's socket (see
 * `protocol.ts`'s `IPC_VERBS` doc comment). */
export interface EdgeSettingsBridgeApi {
  get(): Promise<AppSettings>;
  set(next: Partial<AppSettings>): Promise<AppSettings>;
  /** Settings → Remove Landfall Edge… (T092): the bundled uninstaller's
   * report; `dryRun` for the confirmation sheet. */
  remove(options: { dryRun: boolean }): Promise<UninstallReport>;
}

export interface AppSettings {
  launchAtLogin: boolean;
}

export interface UninstallReport {
  version: 1;
  ok: boolean;
  exitCode: 0 | 1;
  outcomes: Array<{ displayName: string; status: string; detail?: string; path?: string; removedEntries?: number }>;
}

export async function removeEdge(options: { dryRun: boolean }): Promise<UninstallReport> {
  const bridge = window.landfallEdgeSettings;
  if (!bridge) throw new Error('This window has no bridge to Landfall Edge.');
  return bridge.remove(options);
}

/** What the renderer tells the main process about where it is, so the
 * application menu can enable/disable items (panel-navigation §3). */
export interface PageReport {
  page: string;
  admin: boolean;
  signedIn: boolean;
  canGoBack: boolean;
}

/** The navigation bridge `preload.ts` exposes
 * (specs/20260914-090029-edge-desktop-parity, T052): exactly two methods. A
 * menu item or a notification click arrives as a `Destination` (or the
 * `back` sentinel); the renderer reports its page after every change. */
export interface EdgeNavBridgeApi {
  onNavigate(cb: (dest: unknown) => void): () => void;
  report(report: PageReport): void;
}

declare global {
  interface Window {
    landfallEdge?: EdgeBridgeApi;
    landfallEdgeSettings?: EdgeSettingsBridgeApi;
    landfallEdgeNav?: EdgeNavBridgeApi;
  }
}

/**
 * The frame, as the panel reads it.
 *
 * ⚠️ STRUCTURALLY TYPED FROM WHAT THE PANEL RENDERS, NOT IMPORTED FROM
 * `@landfall/context-frame`. That is deliberate: `ContextFrame` is core-api's
 * policy output, the daemon caches it OPAQUELY (`store.ts`'s `FrameSnapshotRow`
 * — "the daemon does not interpret core-api's policy output"), and a panel
 * built from a version of the frame it was compiled against would break on a
 * control plane that added a field. Everything below is optional for the same
 * reason: a panel that throws because an older daemon's cached frame lacks a
 * field is a panel that goes blank mid-incident.
 */
export interface PanelFrame {
  /** The room's identity, added by the daemon's `frame` verb the moment it
   * joins — before the first hydration lands (read-verbs.ts). */
  incidentId?: string;
  slug?: string;
  incident?: {
    title?: string | null;
    severity?: string | null;
    status?: string | null;
  };
  brief?: {
    established?: BriefItem[];
    workingTheory?: BriefItem[];
    disproved?: BriefItem[];
    open?: BriefItem[];
  };
  participants?: PanelParticipant[];
}

export interface BriefItem {
  seq?: number;
  statement?: string;
  by?: string;
  basis?: string;
}

export interface PanelParticipant {
  humanActorId?: string;
  displayName?: string;
  kind?: string;
  edgeAgentLabel?: string;
  doing?: string;
  active?: boolean;
}

/** How the panel is doing at reaching the DAEMON — distinct from how the daemon
 * is doing at reaching the CONTROL PLANE (`StatusResult['controlPlane']`).
 * Keeping the two apart is exactly what T055 is. */
export type PanelDaemonState =
  | { kind: 'connected'; status: StatusResult }
  | { kind: 'daemon-absent'; message: string }
  | { kind: 'socket-unusable'; message: string }
  | { kind: 'verb-failed'; message: string }
  | { kind: 'no-bridge' };

const NO_BRIDGE: EdgeRpcEnvelope<never> = {
  ok: false,
  kind: 'verb-failed',
  message:
    'This window is not running inside Landfall Edge, so it has no way to reach the daemon.',
};

export async function call<T>(
  verb: IpcVerb,
  params?: Record<string, unknown>,
  options?: { timeoutMs?: number },
): Promise<EdgeRpcEnvelope<T>> {
  const bridge = window.landfallEdge;
  if (!bridge) return NO_BRIDGE;
  try {
    return await bridge.call<T>(verb, params, options);
  } catch (error) {
    // The bridge itself rejected — an unknown verb, or a non-cloneable param.
    // A panel bug, not a daemon state, and reported as such rather than as
    // "the daemon is down".
    return {
      ok: false,
      kind: 'verb-failed',
      message: error instanceof Error ? error.message : 'The panel could not call the daemon.',
    };
  }
}

export async function readStatus(): Promise<PanelDaemonState> {
  const envelope = await call<StatusResult>('status');
  if (envelope.ok) return { kind: 'connected', status: envelope.result };
  if (!window.landfallEdge) return { kind: 'no-bridge' };
  return { kind: envelope.kind, message: envelope.message };
}

export async function readFrame(): Promise<Aged<PanelFrame | null> | undefined> {
  const envelope = await call<Aged<PanelFrame | null>>('frame');
  return envelope.ok ? envelope.result : undefined;
}

// `readTimeline`/`castVote` used to live here for the hand-written war room.
// Deleted 2026-09-14 (specs/20260914-090029-edge-desktop-parity, T048): the
// incident page mounts the shared lib, whose reads and writes go through the
// host transport (`transport.ts` → `api.request`), and a vote it casts gets
// the server's answer or a visible failure rather than a spooled ack (spec
// FR-009 as amended). The daemon's `timeline`/`vote` verbs remain for the
// ACP/MCP surfaces and their tests.

/** FR-043 discovery, read through the daemon (T129): the renderer has no
 * filesystem, so the probe runs there and the list arrives here. */
export async function readHarnesses(): Promise<DiscoveredHarness[]> {
  const envelope = await call<Aged<DiscoveredHarness[]>>('harnesses');
  return envelope.ok ? envelope.result.value : [];
}

/** Attach HOSTS and this machine's attachment through each (feature
 * 20260905-104436, T039). */
export async function readHosts(): Promise<AttachHostStatus[]> {
  const envelope = await call<Aged<AttachHostStatus[]>>('hosts');
  return envelope.ok ? envelope.result.value : [];
}

/** Each harness's own icon, as a `data:` URL, keyed by harness id
 * (2026-09-11). Absent for a harness with no GUI app bundle to read one
 * from — `FirstRun.tsx`'s monogram is the fallback, never an error state. */
export async function readHarnessIcons(): Promise<Record<string, string>> {
  const envelope = await call<Aged<Record<string, string>>>('icons');
  return envelope.ok ? envelope.result.value : {};
}

/** What this install carries, can install, or must get from a vendor
 * (specs/20260914-090029-edge-desktop-parity, T087/T090; data-model §7). */
export async function readComponents(): Promise<ComponentStatus[]> {
  const envelope = await call<Aged<ComponentStatus[]>>('components');
  return envelope.ok ? envelope.result.value : [];
}

/** The `landfall` CLI's room daemon as the Edge daemon last saw it (feature
 * 20260922-local-room-daemon, FR-012). `available: false` is the common case
 * (no agent has joined a room from this machine), never an error. */
export async function readCliRooms(): Promise<CliDaemonRooms> {
  const envelope = await call<Aged<CliDaemonRooms>>('cliRooms');
  return envelope.ok ? envelope.result.value : { available: false, socketPath: '', rooms: [] };
}

/** Self-install §3: start the one-click install. Acceptance, never a
 * verdict — progress arrives through `components`. */
export async function installComponent(
  id: InstallableComponent,
  harnessId: string | undefined,
  idempotencyKey: string,
): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('installComponent', { id, ...(harnessId ? { harnessId } : {}), idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

/** Attach a harness at a tier (T130). Acceptance, never a verdict. */
export async function attachHarness(harnessId: string, tier: string, idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('attach', { harnessId, tier, idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

/**
 * Attach through a HOST (feature 20260905-104436, T039; one owner action
 * since specs/20260914-090029-edge-desktop-parity, T099). No channel: the
 * daemon writes its snapshot and reveals it; the owner's import arrives
 * through `hosts`. Calling it again while pending reveals the file again.
 */
export async function attachHost(hostId: string, idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('attach', { harnessId: 'claude-code', tier: 'full', host: hostId, idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

export async function detachHost(hostId: string, idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('detach', { harnessId: 'claude-code', host: hostId, idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

// ---------------------------------------------------------------------------
// Org session (specs/20260911-153730-org-signin-dashboard, T026)
// ---------------------------------------------------------------------------

export interface OrgSessionSummary {
  signedIn: boolean;
  email?: string;
  orgName?: string;
  orgSlug?: string;
  /** `owner`/`admin`/`member` in the active org; gates the org Settings
   * destination (`NavRail`), never a permission the daemon enforces. */
  role?: string;
  expiresAt?: string;
  expiresSoon?: boolean;
}

export interface OrgListItem {
  slug: string;
  name: string;
  role: string;
}

/** `org.session` — the ONLY shape the panel ever sees for sign-in state,
 * never a token (`ORG_VERBS`'s own hard invariant). Falls back to
 * signed-out on any bridge failure, matching `readHarnesses()`'s fail-open
 * shape: a panel that cannot reach the daemon shows "not signed in", never
 * an error state that blocks the rest of the UI. */
export async function readOrgSession(): Promise<AgedOrg<OrgSessionSummary>> {
  const envelope = await call<AgedOrg<OrgSessionSummary>>('org.session');
  return envelope.ok
    ? envelope.result
    : { value: { signedIn: false }, fetchedAt: new Date().toISOString(), freshnessMs: 0, stale: true };
}

/** `org.list` — every organization this user belongs to (FR-006a). */
export async function readOrgList(): Promise<{ orgs: OrgListItem[]; stale: boolean }> {
  const envelope = await call<AgedOrg<OrgListItem[]>>('org.list');
  // `stale` is the daemon saying "I could not reach the control plane"; an
  // empty list wearing it is NOT "you belong to no organization", and the
  // picker must not say so (seen live after a 429 at sign-in, 2026-09-14).
  return envelope.ok ? { orgs: envelope.result.value, stale: envelope.result.stale } : { orgs: [], stale: true };
}

/** Triggers the browser-handoff sign-in (research.md R1). Acceptance, never
 * a verdict — the caller learns the outcome by polling `readOrgSession()`,
 * exactly like every other long-running daemon action (`castVote`'s own
 * doc comment explains why this shape is deliberate). */
export async function orgSignIn(idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('org.signIn', { idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

export async function orgSignOut(idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('org.signOut', { idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

/** Switches the active organization (FR-006a). See research.md R6 for the
 * three outcomes this can resolve to server-side — the panel only ever sees
 * `accepted`/`rejected-locally` here, and re-reads `org.session` for the
 * result, same pattern as `orgSignIn`. */
export async function orgSwitch(slug: string, idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('org.switch', { slug, idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

// ---------------------------------------------------------------------------
// Dashboard (specs/20260911-153730-org-signin-dashboard, T040/T041)
// ---------------------------------------------------------------------------

export interface IncidentSummary {
  incidentId: string;
  number: number;
  title: string | null;
  status: string | null;
  severity: string | null;
}

export interface PostmortemSummary {
  incidentId: string;
  number: number;
  title: string | null;
  postmortemStatus: string;
  postmortemUpdatedAt: string;
}

export interface MemberSummary {
  userId: string;
  displayName: string;
  role: string;
}

export interface AgedOrgList<T> {
  value: T[];
  stale: boolean;
}

export interface DashboardSnapshot {
  incidents: AgedOrgList<IncidentSummary>;
  postmortems: AgedOrgList<PostmortemSummary>;
  members: AgedOrgList<MemberSummary>;
}

const EMPTY_ORG_LIST: AgedOrgList<never> = { value: [], stale: false };

/** `org.dashboard` — composes incidents/postmortems/members, each
 * independently stale-marked (FR-010). Falls back to an honest empty
 * (never stale-but-hidden) shape on a bridge failure, matching every other
 * read helper's fail-open convention in this file. */
export async function readOrgDashboard(): Promise<DashboardSnapshot> {
  const envelope = await call<DashboardSnapshot>('org.dashboard');
  return envelope.ok
    ? envelope.result
    : { incidents: EMPTY_ORG_LIST, postmortems: EMPTY_ORG_LIST, members: EMPTY_ORG_LIST };
}

/** Opens an incident from the dashboard as a live war room, using the
 * already-authenticated org session — never a `/j/<code>` ticket (FR-005;
 * `ORG_VERBS`'s own doc comment in `protocol.ts`). */
export async function orgOpenIncident(incidentId: string, idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('org.openIncident', { incidentId, idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

// ---------------------------------------------------------------------------
// Settings (specs/20260911-153730-org-signin-dashboard, T043/T044)
// ---------------------------------------------------------------------------

const DEFAULT_SETTINGS: AppSettings = { launchAtLogin: false };

/** Reads machine-level settings via the SEPARATE `landfallEdgeSettings`
 * bridge — never `landfallEdge.call`, since settings never cross the
 * daemon's socket. Falls back to the honest default when the bridge is
 * unavailable (this window is not running inside Landfall Edge, matching
 * `readStatus()`'s own `no-bridge` case). */
export async function readSettings(): Promise<AppSettings> {
  try {
    return (await window.landfallEdgeSettings?.get()) ?? DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function writeSettings(next: Partial<AppSettings>): Promise<AppSettings> {
  const result = await window.landfallEdgeSettings?.set(next);
  if (!result) throw new Error('This window is not running inside Landfall Edge.');
  return result;
}
