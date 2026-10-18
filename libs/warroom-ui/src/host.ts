// host.ts — THE injection seam (Landfall Edge T015b).
//
// `libs/warroom-ui` is the war-room React surface, extracted out of `apps/web`
// so the Electron panel can render the SAME code instead of reimplementing a
// Socket.IO client and its resync/dedupe protocol. plan.md's Structure Decision
// names that reuse as one of the three concrete things keeping `apps/edge` in
// this monorepo.
//
// ⚠️ T015 IS EXPLICIT THAT THIS IS "NOT A COPY AND IS NOT FREE". The files
// inherited four things from `apps/web`'s shell that a second host does not
// have, and this file is where each of them becomes an INPUT rather than an
// assumption:
//
//   1. `API_BASE` — `apps/web` reads it from `import.meta.env.VITE_API_BASE` at
//      BUILD time. The Edge daemon learns its control plane at SIGN-IN time,
//      from the workspace the responder joined. A build-time constant cannot
//      express that.
//   2. THE ACCESS TOKEN — `apps/web` keeps it in `localStorage` under
//      `landfall.accessToken`, with a cross-tab `navigator.locks` refresh
//      protocol. The panel holds no token at all: the DAEMON owns the edge
//      session, and the panel authenticates to it by filesystem permission
//      (`contracts/panel-daemon-ipc.md` — "no verb returns a token or
//      credential"). Two genuinely different answers, so the question has to be
//      asked rather than answered here.
//   3. ROUTING — `apps/web` has no client-side router: `App.tsx` re-parses
//      `window.location` on every render and `navigate()` pushes history state
//      (`app/navigate.ts`). A panel has no address bar and no Back button. So
//      `href` and `handleLinkClick` are supplied, not imported.
//   4. THE TANSTACK QUERY CLIENT — deliberately NOT in this interface. It
//      travels through React context, so the host supplies it by wrapping the
//      surface in its own `QueryClientProvider`; the components call
//      `useQueryClient()` and never construct one. Naming it here would invite a
//      second client, and two query clients in one tree is a cache that
//      silently does not invalidate.
//
// FAIL LOUD, NOT SILENT. {@link warRoomHost} THROWS when unconfigured rather
// than defaulting to `http://localhost:3001`. A default would let the panel
// start, render, and quietly talk to nothing — the failure would look like an
// empty war room during an incident, which is the worst possible moment to
// discover a missing call to {@link configureWarRoomUi}.

import type React from 'react';

/** Everything the war-room surface needs from whatever application is hosting
 * it. Small on purpose: every entry here is a thing the two hosts genuinely
 * answer differently. */
export interface WarRoomHost {
  /** Origin of the Landfall API, e.g. `https://api.landfalls.ai`. No trailing
   * slash; {@link orgPath} appends. */
  apiBase: string;
  /** The bearer token for API calls, or `null` when there is none. Called per
   * request rather than captured, so a refresh is picked up without a
   * reconfiguration. */
  getAccessToken(): string | null;
  /**
   * Given a 401, try ONCE to obtain a fresh token; resolve `true` if the caller
   * should retry. `apps/web` wires its feature-114 silent refresh here. A host
   * with nothing to refresh returns `false`, which is byte-identical to the
   * behaviour before refresh existed.
   */
  refreshSession?(): Promise<boolean>;
  /**
   * Where the Socket.IO `/realtime` namespace lives, when it is not on
   * {@link apiBase}. `apps/web` reads this from `VITE_WS_BASE` because its
   * deployment puts the WebSocket behind a different edge route than the REST
   * API; the Edge daemon connects to the control plane it signed in against.
   * Omitted means "the same origin as the API", which is the default both hosts
   * use most of the time.
   */
  wsBase?: string;
  /** A non-default Socket.IO `path`, when the deployment's reverse proxy needs
   * one (`apps/web`'s `VITE_WS_PATH`). */
  wsPath?: string;
  /**
   * Origins of the docs site and the LocalStack sandbox, for the two org
   * surfaces that link to them (specs/20260914-090029-edge-desktop-parity,
   * P3a): `apps/web` reads `VITE_DOCS_BASE`/`VITE_SANDBOX_BASE`; the Edge
   * panel supplies neither and those links simply do not render.
   */
  docsBase?: string;
  sandboxBase?: string;
  /**
   * The web app's origin, for links a person pastes elsewhere (feature
   * 20260921-092354: a widget card's "Copy link"). A GETTER, not a value:
   * `apps/web` knows it at import time but the Edge panel learns it from the
   * daemon's status after sign-in, and `configureWarRoomUi` runs once at boot.
   * Returning `undefined` hides every affordance that would mint such a link.
   */
  webBase?: () => string | undefined;
  /** In-app URL builders. See {@link WarRoomRoutes}. */
  href: WarRoomRoutes;
  /**
   * Intercept an internal link click.
   *
   * `apps/web` passes its `handleLinkClick`, which pushes history state so a
   * link navigates in-place instead of reloading the document — and which
   * deliberately does NOT intercept ctrl/cmd-click, middle-click or an external
   * URL. A host with no router omits this and every anchor behaves natively,
   * which is the correct answer for a panel with no address bar.
   */
  handleLinkClick?(event: React.MouseEvent<HTMLAnchorElement>, href: string | undefined): void;
  /**
   * HOW the surface reaches the network, when it is not `fetch` and
   * `socket.io-client` (specs/20260914-090029-edge-desktop-parity,
   * contracts/transport-seam.md §1). Absent means today's behaviour, and
   * `apps/web` sets nothing. The Edge panel supplies one that hands every
   * request to its daemon over the local socket: the renderer never holds a
   * token, an origin or a socket of its own (`connect-src 'none'`), and the
   * daemon answers mirror-served reads without touching the network at all.
   * Exactly three places in this lib consult it — `api/client.ts`'s
   * `request()`, `api/warroom.ts`'s `fetchArtifactBlob` and
   * `warroom/hooks/useLiveRoom.ts` — and `apps/edge/test/lib-network-sites.spec.ts`
   * fails the build on a fourth.
   */
  transport?: WarRoomTransport;
  /**
   * How a viewer of the room is recorded as present (feature
   * 20260921-101054, research R1; FR-002). `useLiveRoom` calls `heartbeat`
   * on mount and every 30 s while the room is open, and `leave` on unmount
   * and on `pagehide`. `apps/web` wires both to `POST …/edge/presence/
   * heartbeat|leave`; `leave` there is a keepalive request, because a plain
   * one is cancelled by the navigation it runs during. The Edge panel leaves
   * this ABSENT: its viewer is already counted by the daemon's own join, and
   * a second entry would show one person twice.
   */
  presence?: WarRoomPresence;
  /**
   * Whether this session may write to the room (FR-034). `false` hides every
   * control that appends — the composer, the listening toggle, reactions,
   * replies — while rows and chips still render. Absent means `true`, which
   * is byte-identical to the behaviour before the flag existed: both hosts
   * today only ever render for a writable member session.
   */
  canWrite?: boolean;
}

/** See {@link WarRoomHost.presence}. */
export interface WarRoomPresence {
  /** Record `tabId` as present in the room. Rejections are swallowed by the
   * caller: a missed heartbeat is a stale dot, not a broken room. */
  heartbeat(slug: string, incident: string, tabId: string): Promise<void>;
  /** Mark `tabId` away. Fire-and-forget: it runs during unload. */
  leave(slug: string, incident: string, tabId: string): void;
}

/** A replacement for `fetch` + `socket.io-client`, supplied by a host whose
 * renderer must not reach the network itself. See {@link WarRoomHost.transport}. */
export interface WarRoomTransport {
  /** The same `(url, init)` shape `fetch` receives from `api/client.ts`. Must
   * resolve a real `Response` so `ok`/`status`/`json()`/`blob()` behave
   * identically to the network path. */
  request(
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ): Promise<Response>;
  /** Open the live feed for one incident. `sinceSeq` is `null` on a fresh
   * subscribe; the connection replays from it on a resync. */
  realtime(opts: { slug: string; incidentId: string; sinceSeq: number | null }): RealtimeConnection;
}

/** The subset of a Socket.IO socket the war room actually uses. */
export type RealtimeEvent =
  | 'connect'
  | 'disconnect'
  | 'incident.event'
  | 'presence.updated'
  | 'voice.partial'
  | 'incident.delivery';

export interface RealtimeConnection {
  on(event: RealtimeEvent, handler: (payload: unknown) => void): void;
  emit(event: 'resync' | 'incident.subscribe', payload: { incidentId: string; sinceSeq?: number }): void;
  close(): void;
}

/**
 * The routes the war-room surface links to — and ONLY those.
 *
 * Deliberately narrower than `apps/web/src/app/routes.ts`'s full `href` object:
 * the war room links to the org dashboard and to its own four incident
 * sub-tabs, and nothing here should be able to link to sign-in, integrations or
 * security settings. Narrowing the port is what stops the lib growing a
 * dependency on the web shell's whole navigation surface by accident.
 */
export interface WarRoomRoutes {
  org(slug: string): string;
  warroom(slug: string, incident: string, sub?: string | null): string;
  postmortem(slug: string, incident: string): string;
  comms(slug: string, incident: string): string;
  /** Kept for one release (specs/20261018-ui-overhaul, T044): the Status tab merged into
   * Comms, so a host answers this with Comms' Sent view and the lib's own `href.status`
   * builds the plain Comms href. Remove with the alias. */
  status(slug: string, incident: string): string;
  /** Main-Context Governance (feature 20260903-101046): the incident's Context view. */
  context(slug: string, incident: string): string;
  /** 20260921-112107: the organisation's page for one entity (`key` = `<kind>:<id>`). Optional: a
   * host without organisation pages omits it and entity chips render as plain text. */
  resources?(slug: string, key: string): string;
  /** 20261002-second-brain-learning-cycle: the company second brain, for the room's "learned"
   * card. Optional like `resources`: a host without organisation pages omits it and the card's
   * lessons render as plain text. */
  grandbo?(slug: string): string;
}

let host: WarRoomHost | undefined;

/** Install the host. Called once, at startup, before anything renders. */
export function configureWarRoomUi(next: WarRoomHost): void {
  host = next;
}

/** Read the host, or throw. See the file header for why this is not a default. */
export function warRoomHost(): WarRoomHost {
  if (!host) {
    throw new Error(
      '@landfall/warroom-ui was used before configureWarRoomUi() was called. ' +
        'The hosting application must supply apiBase, getAccessToken and href at startup — ' +
        'there is deliberately no default, because a default would let a panel render an ' +
        'empty war room while silently talking to nothing.',
    );
  }
  return host;
}

/** Testing/teardown hook. Not exported from the package barrel: a production
 * caller has no reason to un-configure the host mid-session. */
export function __resetWarRoomHostForTests(): void {
  host = undefined;
}

/** Has a host been installed? For a host that wants to check rather than catch. */
export function isWarRoomUiConfigured(): boolean {
  return host !== undefined;
}
