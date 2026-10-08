// bridge.ts — the JSON-RPC-over-postMessage side of Landfall's MCP Apps
// (feature 20260921-160000; three frames and tools/call since
// specs/20261008-150000-edge-components, FR-10, dated 2026-10-08).
//
// A frame speaks the minimum the extension defines:
//   - it announces itself with `ui/initialize`, and once the host answers it sends
//     `ui/notifications/initialized` and takes the host's theme from the answer;
//   - it receives `ui/notifications/tool-result` when the host has a result to render,
//     and `ui/notifications/host-context-changed` when the host's theme changes;
//   - it sends `ui/open-link` when somebody clicks through to Landfall;
//   - it sends `tools/call` (2026-10-08) when somebody presses Refresh, or "Show the
//     room" on the switchboard, and reads the host's response to that request.
//
// What changed on 2026-10-08, and why it is safe. Until then this header said the
// frame "never sends `tools/call`". The canvas could not have refreshed anyway: it
// carried no name for its incident that the server would resolve (review finding 3 of
// specs/20261008-150000-edge-components). The server now puts the incident's display
// id ("Acme 42") in the canvas meta, and a frame may call ONLY this connector's own
// read tools, by fixed name, with that display id as the one argument. The call goes
// through the host to the same server, under the same grant, through the same gates as
// a call the model makes; a frame gains no reach it did not already have by being drawn.
//
// It never requests a display mode and never touches the network. Everything below the
// transport is a pure function so it can be tested without a frame, a host or a DOM.
import type { WidgetVM } from '../widgets/types';

export interface CanvasPayload {
  title: string;
  widgets: WidgetVM[];
  /** The incident's display id, the argument Refresh sends to `get_incident_status`. */
  incident?: string;
  /** Always built by {@link landfallUrl}; never a URL that arrived in widget data. */
  openUrl?: string;
  onOpen?: (url: string) => void;
}

/** What the server puts in the tool result the host forwards to this frame. */
export interface ToolResultPayload {
  title?: unknown;
  widgets?: unknown;
  incident?: unknown;
  /** Landfall's own public base URL, supplied by the server. */
  baseUrl?: unknown;
  slug?: unknown;
  incidentId?: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 500): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? Array.from(v.trim()).slice(0, max).join('') : undefined;
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

const HTTPS_BASE = /^https:\/\/[^\s/?#]+/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * Build a link into one incident, or return undefined.
 *
 * **Currently unreachable by design, and kept deliberately.** The canvas carries no
 * incident id to build a link from: that id is on the connector's raw-identifier drop
 * list, and `IncidentCanvasView` records why exempting it is not an option. So today
 * the card has no link to its own room. This function stays because it encodes the
 * RULE that any future link must satisfy, and because `readPayload` still calls it to
 * prove that a URL smuggled into a payload never becomes one.
 *
 * **It and {@link incidentsPageUrl} are the only ways a URL is ever produced in a
 * frame, and that is the point.** Asking the host to open a link is egress performed on
 * the frame's behalf. Widget data is agent-derived from telemetry and repository
 * integrations, and the widget contract validates an external URL only as "starts with
 * https", any host. So a payload-supplied URL reaching `ui/open-link` would let a
 * sandboxed frame ask somebody's chat client to open an attacker's address with
 * incident text in the query string.
 *
 * Hence: the base must be an absolute https origin the SERVER supplied, the path is
 * assembled here from identifier fragments, and anything that fails either check
 * yields undefined rather than a guess.
 */
export function landfallUrl(baseUrl: unknown, slug: unknown, incidentId: unknown): string | undefined {
  if (typeof baseUrl !== 'string' || !HTTPS_BASE.test(baseUrl)) return undefined;
  if (typeof slug !== 'string' || !SLUG.test(slug)) return undefined;
  if (typeof incidentId !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(incidentId)) return undefined;
  return `${baseUrl.replace(/\/+$/, '')}/o/${slug}/incidents/${incidentId}`;
}

/**
 * The organization's incidents page in the web app, or undefined
 * (specs/20261008-150000-edge-components FR-10).
 *
 * This is where "Open in Landfall" goes from the switchboard and the room card, and
 * not to the room itself, for the same reason {@link landfallUrl} is unreachable: the
 * web app opens a room only by its raw id, which no frame is ever given. The incidents
 * page lists the room by the number the card shows. The same rules hold: an https base
 * the server supplied, a slug-shaped slug, the path and query assembled here.
 */
export function incidentsPageUrl(baseUrl: unknown, slug: unknown): string | undefined {
  if (typeof baseUrl !== 'string' || !HTTPS_BASE.test(baseUrl)) return undefined;
  if (typeof slug !== 'string' || !SLUG.test(slug)) return undefined;
  const origin = (HTTPS_BASE.exec(baseUrl) as RegExpExecArray)[0];
  return `${origin}/?org=1&slug=${slug}&tab=incidents`;
}

/**
 * An incident's display id as the server named it ("Acme 42"), or undefined. Bounded
 * and single-line: it is sent back to the server as a tool argument and nothing else.
 */
export function incidentRef(v: unknown): string | undefined {
  const s = str(v, 120);
  return s && !/[\r\n]/.test(s) ? s : undefined;
}

/**
 * Narrow a canvas payload into something renderable.
 *
 * Deliberately forgiving about SHAPE and strict about TRUST: a malformed payload
 * renders fewer cards rather than throwing, but no field here can introduce a URL.
 * The card contents themselves are already validated server-side against the closed
 * widget contract and are rendered as text by the bodies.
 */
export function readPayload(raw: unknown, onOpen?: (url: string) => void): CanvasPayload | null {
  if (!isObj(raw)) return null;
  const widgets = Array.isArray(raw.widgets) ? (raw.widgets.filter(isObj) as unknown as WidgetVM[]) : [];
  // The server sends no link ingredients for the canvas, so this is always undefined.
  // It is still computed through `landfallUrl` rather than skipped, so that a payload
  // which somehow carried `baseUrl`/`slug`/`incidentId` would still have to pass every
  // check instead of finding an unguarded path open.
  const openUrl = landfallUrl(raw.baseUrl, raw.slug, raw.incidentId);
  const incident = incidentRef(raw.incident);
  return {
    title: typeof raw.title === 'string' ? raw.title : '',
    widgets,
    ...(incident ? { incident } : {}),
    ...(openUrl ? { openUrl } : {}),
    ...(onOpen ? { onOpen } : {}),
  };
}

// ---------------------------------------------------------------------------
// The switchboard and the room (specs/20261008-150000-edge-components FR-10)
// ---------------------------------------------------------------------------

/** One switchboard card. Every field is text the frame renders as text. */
export interface IncidentCard {
  incident: string;
  title: string;
  severity?: string;
  status?: string;
  elapsed?: string;
  /** How many people have acted in the room, when the server could count them. */
  people?: number;
}

export interface IncidentsPayload {
  org: string;
  incidents: IncidentCard[];
  /** The organization's incidents page, built by {@link incidentsPageUrl}. */
  openUrl?: string;
}

/** The switchboard can draw this many cards before saying how many more there are. */
export const SWITCHBOARD_MAX = 25;

/** Narrow the switchboard payload. A row with no display id is dropped, never guessed. */
export function readIncidents(raw: unknown): IncidentsPayload | null {
  if (!isObj(raw)) return null;
  const rows = Array.isArray(raw.incidents) ? raw.incidents.filter(isObj) : [];
  const incidents: IncidentCard[] = [];
  for (const r of rows.slice(0, SWITCHBOARD_MAX)) {
    const incident = incidentRef(r.incident);
    if (!incident) continue;
    const severity = str(r.severity, 40);
    const status = str(r.status, 40);
    const elapsed = str(r.elapsed, 40);
    const people = num(r.people);
    incidents.push({
      incident,
      title: str(r.title, 200) ?? 'Untitled incident',
      ...(severity ? { severity } : {}),
      ...(status ? { status } : {}),
      ...(elapsed ? { elapsed } : {}),
      ...(people !== undefined && people >= 0 ? { people: Math.floor(people) } : {}),
    });
  }
  const openUrl = incidentsPageUrl(raw.baseUrl, raw.slug);
  return { org: str(raw.org, 120) ?? '', incidents, ...(openUrl ? { openUrl } : {}) };
}

export interface RoomClaim {
  statement: string;
  basis?: string;
  whatWouldEstablishIt?: string;
}

export interface RoomPerson {
  name: string;
  kind?: string;
  via?: string;
  presence?: 'here' | 'away';
  doing?: string;
  latest?: { text: string; type?: string; at?: string; confidence?: string; basis?: string };
}

export interface RoomEntry {
  who: string;
  text: string;
  at?: string;
  type?: string;
  confidence?: string;
}

export interface RoomPayload {
  incident: string;
  title: string;
  lifecycle?: string;
  status?: string;
  phase?: string;
  severity?: string;
  focus?: { text: string; by?: string };
  elapsed?: string;
  established: RoomClaim[];
  open: RoomClaim[];
  people: RoomPerson[];
  timeline: RoomEntry[];
  openUrl?: string;
}

function readClaims(v: unknown): RoomClaim[] {
  if (!Array.isArray(v)) return [];
  const out: RoomClaim[] = [];
  for (const c of v.filter(isObj).slice(0, 10)) {
    const statement = str(c.statement, 400);
    if (!statement) continue;
    const basis = str(c.basis, 40);
    const what = str(c.whatWouldEstablishIt, 300);
    out.push({ statement, ...(basis ? { basis } : {}), ...(what ? { whatWouldEstablishIt: what } : {}) });
  }
  return out;
}

/** Narrow the room payload. Without a display id there is no room to draw. */
export function readRoom(raw: unknown): RoomPayload | null {
  if (!isObj(raw)) return null;
  const incident = incidentRef(raw.incident);
  if (!incident) return null;

  const people: RoomPerson[] = [];
  for (const p of (Array.isArray(raw.people) ? raw.people : []).filter(isObj).slice(0, 20)) {
    const name = str(p.name, 80);
    if (!name) continue;
    const latest = isObj(p.latest) ? p.latest : undefined;
    const latestText = latest ? str(latest.text, 400) : undefined;
    const presence = p.presence === 'here' || p.presence === 'away' ? p.presence : undefined;
    const kind = str(p.kind, 20);
    const via = str(p.via, 80);
    const doing = str(p.doing, 200);
    people.push({
      name,
      ...(kind ? { kind } : {}),
      ...(via ? { via } : {}),
      ...(presence ? { presence } : {}),
      ...(doing ? { doing } : {}),
      ...(latest && latestText
        ? {
            latest: {
              text: latestText,
              ...(str(latest.type, 60) ? { type: str(latest.type, 60) } : {}),
              ...(str(latest.at, 40) ? { at: str(latest.at, 40) } : {}),
              ...(str(latest.confidence, 40) ? { confidence: str(latest.confidence, 40) } : {}),
              ...(str(latest.basis, 40) ? { basis: str(latest.basis, 40) } : {}),
            },
          }
        : {}),
    });
  }

  const timeline: RoomEntry[] = [];
  for (const e of (Array.isArray(raw.timeline) ? raw.timeline : []).filter(isObj).slice(-12)) {
    const text = str(e.text, 400);
    if (!text) continue;
    timeline.push({
      who: str(e.who, 80) ?? 'Someone',
      text,
      ...(str(e.at, 40) ? { at: str(e.at, 40) } : {}),
      ...(str(e.type, 60) ? { type: str(e.type, 60) } : {}),
      ...(str(e.confidence, 40) ? { confidence: str(e.confidence, 40) } : {}),
    });
  }

  const focusText = isObj(raw.focus) ? str(raw.focus.text, 200) : undefined;
  const focusBy = isObj(raw.focus) ? str(raw.focus.by, 80) : undefined;
  const openUrl = incidentsPageUrl(raw.baseUrl, raw.slug);
  const opt = (k: string, max = 60): Record<string, string> => {
    const v = str(raw[k], max);
    return v ? { [k]: v } : {};
  };
  return {
    incident,
    title: str(raw.title, 200) ?? 'Untitled incident',
    ...opt('lifecycle'),
    ...opt('status'),
    ...opt('phase'),
    ...opt('severity'),
    ...opt('elapsed'),
    ...(focusText ? { focus: { text: focusText, ...(focusBy ? { by: focusBy } : {}) } } : {}),
    established: readClaims(raw.established),
    open: readClaims(raw.open),
    people,
    timeline,
    ...(openUrl ? { openUrl } : {}),
  };
}

// ---------------------------------------------------------------------------
// Envelopes
// ---------------------------------------------------------------------------

/** The JSON-RPC envelope the extension uses over postMessage. */
export interface RpcMessage {
  jsonrpc: '2.0';
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

/** Is this a `ui/notifications/tool-result` carrying something to render? */
export function isToolResultNotification(msg: unknown): msg is RpcMessage {
  return isObj(msg) && msg.jsonrpc === '2.0' && msg.method === 'ui/notifications/tool-result';
}

/**
 * The keys the server writes each frame's payload under. Namespaced to Landfall's own
 * domain because the specification reserves `modelcontextprotocol.io/` prefixes.
 *
 * These constants are the contract between two packages that cannot import each
 * other: `libs/mcp-gateway/src/ui-resource.ts` (`UI_META_KEYS`) writes them, this
 * reads them. Getting one wrong is silent: the frame renders its waiting state forever
 * and every test still passes, which is exactly what happened in the first draft of
 * the canvas, where this file read three fields the server never writes.
 */
export const CANVAS_META_KEY = 'ai.landfalls/canvas';
export const INCIDENTS_META_KEY = 'ai.landfalls/incidents';
export const ROOM_META_KEY = 'ai.landfalls/room';

/**
 * A frame's payload inside one tool result (`{content, _meta, structuredContent}`),
 * by its meta key. `structuredContent` is a fallback for hosts that normalise a result
 * differently; Landfall's own server writes `_meta`.
 */
export function metaOfResult(result: unknown, key: string): unknown {
  if (!isObj(result)) return null;
  const meta = isObj(result._meta) ? result._meta : undefined;
  const payload = meta?.[key];
  if (isObj(payload)) return payload;
  return isObj(result.structuredContent) ? result.structuredContent : null;
}

/**
 * A frame's payload out of a tool-result notification.
 *
 * `_meta` is where the server actually puts it, so that is checked first and at both
 * nesting levels, because a host may forward the tool result whole (`params.result`)
 * or splice its fields onto the notification (`params`). The `structuredContent` and
 * `payload` fallbacks are kept for hosts that normalise a result differently; they
 * cost nothing and they are not where Landfall's own server writes.
 */
export function payloadOf(msg: RpcMessage, key: string = CANVAS_META_KEY): unknown {
  const params = isObj(msg.params) ? msg.params : {};
  const result = isObj(params.result) ? params.result : undefined;

  for (const envelope of [params, result]) {
    if (!envelope) continue;
    const meta = isObj(envelope._meta) ? envelope._meta : undefined;
    const payload = meta?.[key];
    if (isObj(payload)) return payload;
  }

  if (isObj(params.structuredContent)) return params.structuredContent;
  if (result && isObj(result.structuredContent)) return result.structuredContent;
  return params.payload ?? null;
}

/** The host's theme from an initialize answer or a host-context notification. */
export function themeOf(v: unknown): 'light' | 'dark' | undefined {
  if (!isObj(v)) return undefined;
  const ctx = isObj(v.hostContext) ? v.hostContext : v;
  return ctx.theme === 'light' || ctx.theme === 'dark' ? ctx.theme : undefined;
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

/** The read tools a frame may call, by name. Nothing else is ever sent. */
export const FRAME_TOOLS = ['get_incident_status', 'get_room'] as const;
export type FrameTool = (typeof FRAME_TOOLS)[number];

/** How long a frame waits for the host to answer a `tools/call`. */
export const CALL_TIMEOUT_MS = 20_000;

export interface HostBridge {
  /**
   * Call one of {@link FRAME_TOOLS} through the host with an incident's display id.
   * Resolves with the tool result; rejects on a host error, an `isError` result, a
   * timeout, or a name or argument the frame does not send.
   */
  callTool(name: FrameTool, incident: string): Promise<unknown>;
  /** Ask the host to open an https link the frame built. */
  openLink(url: string): void;
  /** Stop listening. */
  teardown(): void;
}

export interface ConnectOptions {
  /** A tool-result notification from the host. */
  onToolResult: (msg: RpcMessage) => void;
  /** The host's theme, when it says. Applied to `<html data-theme>` by default. */
  onTheme?: (theme: 'light' | 'dark') => void;
}

function applyTheme(theme: 'light' | 'dark'): void {
  if (typeof document !== 'undefined') document.documentElement.setAttribute('data-theme', theme);
}

/**
 * Wire a frame to its host.
 *
 * Posts `ui/initialize` once; on the host's answer posts `ui/notifications/initialized`;
 * hands every tool-result notification to `onToolResult`; and matches responses to the
 * frame's own `tools/call` requests by id.
 */
export function connectHost(opts: ConnectOptions): HostBridge {
  const inert: HostBridge = {
    callTool: () => Promise.reject(new Error('no host')),
    openLink: () => undefined,
    teardown: () => undefined,
  };
  if (typeof window === 'undefined') return inert;

  let nextId = 1;
  const post = (msg: RpcMessage): void => window.parent?.postMessage(msg, '*');
  const onTheme = opts.onTheme ?? applyTheme;
  const initId = nextId++;
  const pending = new Map<number | string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  const onMessage = (ev: MessageEvent): void => {
    // Only the embedding host may drive this frame. The extension gives no fixed
    // parent ORIGIN to compare against (the host differs per product and may be
    // opaque), so the check that is actually available and actually meaningful is the
    // source: a message from any other window or frame is ignored. Defence in depth
    // rather than the primary control, since the frame holds no credential, makes no
    // network call, and constructs its own links regardless of what it is told.
    if (ev.source !== window.parent) return;
    const msg: unknown = ev.data;
    if (!isObj(msg) || msg.jsonrpc !== '2.0') return;

    if (isToolResultNotification(msg)) {
      opts.onToolResult(msg);
      return;
    }
    if (msg.method === 'ui/notifications/host-context-changed') {
      const theme = themeOf(msg.params);
      if (theme) onTheme(theme);
      return;
    }
    if (msg.method !== undefined || msg.id === undefined) return;

    // A response. To the initialize request: take the theme and say we are ready.
    if (msg.id === initId) {
      const theme = themeOf(msg.result);
      if (theme) onTheme(theme);
      if (msg.error === undefined) post({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
      return;
    }
    // To one of our tool calls.
    const waiting = pending.get(msg.id as number | string);
    if (!waiting) return;
    pending.delete(msg.id as number | string);
    clearTimeout(waiting.timer);
    if (msg.error !== undefined) {
      waiting.reject(new Error('the host refused the call'));
    } else if (isObj(msg.result) && msg.result.isError === true) {
      waiting.reject(new Error('the tool answered with an error'));
    } else {
      waiting.resolve(msg.result);
    }
  };

  window.addEventListener('message', onMessage);
  post({ jsonrpc: '2.0', id: initId, method: 'ui/initialize', params: {} });

  return {
    callTool(name, incident) {
      // Fixed names and one bounded display-id argument: a frame cannot be talked into
      // calling anything else, whatever arrives in a payload.
      if (!(FRAME_TOOLS as readonly string[]).includes(name)) return Promise.reject(new Error('not a frame tool'));
      const ref = incidentRef(incident);
      if (!ref) return Promise.reject(new Error('no incident to ask about'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error('the host did not answer'));
        }, CALL_TIMEOUT_MS);
        pending.set(id, { resolve, reject, timer });
        post({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: { incident: ref } } });
      });
    },
    openLink(url) {
      // Re-checked at the boundary, not just where it was built: this function is the
      // last point before egress, and a caller that acquired a URL some other way must
      // not be able to use it.
      if (!/^https:\/\//.test(url)) return;
      post({ jsonrpc: '2.0', id: nextId++, method: 'ui/open-link', params: { url } });
    },
    teardown() {
      window.removeEventListener('message', onMessage);
      for (const w of pending.values()) clearTimeout(w.timer);
      pending.clear();
    },
  };
}

/**
 * The canvas frame's wiring, kept for its callers: render every canvas the host
 * delivers. Returns a teardown. `connectHost` is the general form.
 */
export function installBridge(render: (payload: CanvasPayload | null) => void): () => void {
  let bridge: HostBridge | undefined;
  bridge = connectHost({
    onToolResult: (msg) => render(readPayload(payloadOf(msg, CANVAS_META_KEY), (url) => bridge?.openLink(url))),
  });
  return () => bridge?.teardown();
}
