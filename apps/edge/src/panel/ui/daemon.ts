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
  AttachHostStatus,
  EdgeRpcEnvelope,
  IpcVerb,
  StatusResult,
  WriteAck,
} from '../../daemon/ipc/protocol';
import type { TimelineRow } from '../../daemon/ipc/read-verbs';
import type { DiscoveredHarness } from '../../daemon/harness/discover';

/** The bridge `preload.ts` exposes. Declared rather than imported: importing
 * `preload.ts` would execute `contextBridge.exposeInMainWorld` at module scope,
 * which only exists inside a real Electron renderer. */
export interface EdgeBridgeApi {
  call<T = unknown>(
    verb: IpcVerb,
    params?: Record<string, unknown>,
  ): Promise<EdgeRpcEnvelope<T>>;
  verbs(): readonly string[];
}

declare global {
  interface Window {
    landfallEdge?: EdgeBridgeApi;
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

async function call<T>(verb: IpcVerb, params?: Record<string, unknown>): Promise<EdgeRpcEnvelope<T>> {
  const bridge = window.landfallEdge;
  if (!bridge) return NO_BRIDGE;
  try {
    return await bridge.call<T>(verb, params);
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

export async function readTimeline(
  sinceSeq: number,
  limit?: number,
): Promise<Aged<TimelineRow[]> | undefined> {
  const envelope = await call<Aged<TimelineRow[]>>('timeline', {
    sinceSeq,
    ...(limit !== undefined ? { limit } : {}),
  });
  return envelope.ok ? envelope.result : undefined;
}

/**
 * Cast a vote (Landfall Edge T111/T112).
 *
 * ⚠️ THE PANEL NAMES NO VOTER. There is no `humanActorId` here and nowhere to
 * put one: the daemon's edge-session subject is the voter, verified server-side
 * as `req.user.sub`. This is the panel-side face of write-verb rule 1.
 *
 * ⚠️ AND IT RETURNS ACCEPTANCE, NOT A VERDICT. `WriteAck` says the daemon
 * durably queued the vote; whether the proposal passed arrives back through the
 * mirror like every other state change (rule 3). A caller that treated the
 * resolution of this promise as "the proposal is now decided" would be the
 * second source of truth the whole design refuses — which is why nothing is
 * returned from it.
 */
export async function castVote(
  proposalId: string,
  position: 'support' | 'oppose',
  idempotencyKey: string,
): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('vote', { proposalId, position, idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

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

/** Attach a harness at a tier (T130). Acceptance, never a verdict. */
export async function attachHarness(harnessId: string, tier: string, idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('attach', { harnessId, tier, idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

/**
 * Attach through a HOST (feature 20260905-104436, T039). The ack carries the
 * paste values the owner needs; the owner's approval arrives through `hosts`.
 */
export async function attachHost(hostId: string, channelId: string, idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('attach', { harnessId: 'claude-code', tier: 'full', host: hostId, channelId, idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}

export async function detachHost(hostId: string, idempotencyKey: string): Promise<WriteAck | undefined> {
  const envelope = await call<WriteAck>('detach', { harnessId: 'claude-code', host: hostId, idempotencyKey });
  return envelope.ok ? envelope.result : undefined;
}
