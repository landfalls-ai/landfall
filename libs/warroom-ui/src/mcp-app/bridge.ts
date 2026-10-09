// bridge.ts — the JSON-RPC-over-postMessage side of Landfall's MCP App
// (feature 20260921-160000).
//
// The frame speaks the minimum the extension defines: it announces itself with
// `ui/initialize`, receives `ui/notifications/tool-result` when the host has a result
// to render, and sends `ui/open-link` when somebody clicks through to Landfall.
//
// It never sends `tools/call`, never requests a display mode, and never touches the
// network. Everything below the transport is a pure function so it can be tested
// without a frame, a host or a DOM.
import type { WidgetVM } from '../widgets/types';

export interface CanvasPayload {
  title: string;
  widgets: WidgetVM[];
  /** Always built by {@link landfallUrl}; never a URL that arrived in widget data. */
  openUrl?: string;
  onOpen?: (url: string) => void;
}

/** What the server puts in the tool result the host forwards to this frame. */
export interface ToolResultPayload {
  title?: unknown;
  widgets?: unknown;
  /** Landfall's own public base URL, supplied by the server. */
  baseUrl?: unknown;
  slug?: unknown;
  incidentId?: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Build a link into Landfall, or return undefined.
 *
 * **Currently unreachable by design, and kept deliberately.** The canvas carries no
 * incident id to build a link from: that id is on the connector's raw-identifier drop
 * list, and `IncidentCanvasView` records why exempting it is not an option. So today
 * the card has no link. This function stays because it encodes the RULE that any
 * future link must satisfy, and because `readPayload` still calls it to prove that a
 * URL smuggled into a payload never becomes one.
 *
 * **It is the only way a URL could ever be produced in this frame, and that is the point.**
 * Asking the host to open a link is egress performed on the frame's behalf. Widget data
 * is agent-derived from telemetry and repository integrations, and the widget contract
 * validates an external URL only as "starts with https", any host. So a payload-supplied
 * URL reaching `ui/open-link` would let a sandboxed frame ask somebody's chat client to
 * open an attacker's address with incident text in the query string.
 *
 * Inside the war room a link like that is an ordinary anchor on Landfall's own page.
 * Inside a third-party host it is exfiltration and phishing. Hence: the base must be an
 * absolute https origin the SERVER supplied, the path is assembled here from identifier
 * fragments, and anything that fails either check yields undefined rather than a guess.
 */
export function landfallUrl(baseUrl: unknown, slug: unknown, incidentId: unknown): string | undefined {
  if (typeof baseUrl !== 'string' || !/^https:\/\/[^\s/]+/.test(baseUrl)) return undefined;
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return undefined;
  if (typeof incidentId !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(incidentId)) return undefined;
  return `${baseUrl.replace(/\/+$/, '')}/o/${slug}/incidents/${incidentId}`;
}

/**
 * Narrow a tool-result payload into something renderable.
 *
 * Deliberately forgiving about SHAPE and strict about TRUST: a malformed payload
 * renders fewer cards rather than throwing, but no field here can introduce a URL.
 * The card contents themselves are already validated server-side against the closed
 * widget contract and are rendered as text by the bodies.
 */
export function readPayload(raw: unknown, onOpen?: (url: string) => void): CanvasPayload | null {
  if (!isObj(raw)) return null;
  const widgets = Array.isArray(raw.widgets) ? (raw.widgets.filter(isObj) as unknown as WidgetVM[]) : [];
  // The server sends no link ingredients today, so this is always undefined. It is
  // still computed through `landfallUrl` rather than skipped, so that a payload which
  // somehow carried `baseUrl`/`slug`/`incidentId` would still have to pass every check
  // instead of finding an unguarded path open.
  const openUrl = landfallUrl(raw.baseUrl, raw.slug, raw.incidentId);
  return {
    title: typeof raw.title === 'string' ? raw.title : '',
    widgets,
    ...(openUrl ? { openUrl } : {}),
    ...(onOpen ? { onOpen } : {}),
  };
}

/** The JSON-RPC envelope the extension uses over postMessage. */
export interface RpcMessage {
  jsonrpc: '2.0';
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
}

/** Is this a `ui/notifications/tool-result` carrying something to render? */
export function isToolResultNotification(msg: unknown): msg is RpcMessage {
  return isObj(msg) && msg.jsonrpc === '2.0' && msg.method === 'ui/notifications/tool-result';
}

/**
 * The key the server writes the canvas under. Namespaced to Landfall's own domain
 * because the specification reserves `modelcontextprotocol.io/` prefixes.
 *
 * This constant is the contract between two files that cannot import each other:
 * `libs/mcp-gateway/src/mapping.ts` writes it, this reads it. Getting it wrong is
 * silent — the frame renders its waiting state forever and every test still passes —
 * which is exactly what happened in the first draft, where this function read three
 * fields the server never writes and never looked at `_meta` at all.
 */
export const CANVAS_META_KEY = 'ai.landfalls/canvas';

/**
 * Pull the canvas out of a tool-result notification.
 *
 * `_meta` is where the server actually puts it, so that is checked first and at both
 * nesting levels, because a host may forward the tool result whole (`params.result`)
 * or splice its fields onto the notification (`params`). The `structuredContent` and
 * `payload` fallbacks are kept for hosts that normalise a result differently; they
 * cost nothing and they are not where Landfall's own server writes.
 */
export function payloadOf(msg: RpcMessage): unknown {
  const params = isObj(msg.params) ? msg.params : {};
  const result = isObj(params.result) ? params.result : undefined;

  for (const envelope of [params, result]) {
    if (!envelope) continue;
    const meta = isObj(envelope._meta) ? envelope._meta : undefined;
    const canvas = meta?.[CANVAS_META_KEY];
    if (isObj(canvas)) return canvas;
  }

  if (isObj(params.structuredContent)) return params.structuredContent;
  if (result && isObj(result.structuredContent)) return result.structuredContent;
  return params.payload ?? null;
}

/**
 * Wire the frame to its host. Returns a teardown so a test can unwire.
 *
 * The frame posts `ui/initialize` once, then renders whatever arrives. It answers no
 * requests, because it exposes nothing a host could call.
 */
export function installBridge(render: (payload: CanvasPayload | null) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  let nextId = 1;
  const post = (msg: RpcMessage): void => window.parent?.postMessage(msg, '*');

  const openLink = (url: string): void => {
    // Re-checked at the boundary, not just where it was built: this function is the
    // last point before egress, and a caller that acquired a URL some other way must
    // not be able to use it.
    if (!/^https:\/\//.test(url)) return;
    post({ jsonrpc: '2.0', id: nextId++, method: 'ui/open-link', params: { url } });
  };

  const onMessage = (ev: MessageEvent): void => {
    // Only the embedding host may drive this frame. The extension gives no fixed
    // parent ORIGIN to compare against (the host differs per product and may be
    // opaque), so the check that is actually available and actually meaningful is the
    // source: a message from any other window or frame is ignored. Defence in depth
    // rather than the primary control, since the frame holds no credential, makes no
    // network call, and constructs its own links regardless of what it is told.
    if (ev.source !== window.parent) return;
    const msg: unknown = ev.data;
    if (!isToolResultNotification(msg)) return;
    render(readPayload(payloadOf(msg), openLink));
  };

  window.addEventListener('message', onMessage);
  post({ jsonrpc: '2.0', id: nextId++, method: 'ui/initialize', params: {} });
  return () => window.removeEventListener('message', onMessage);
}
