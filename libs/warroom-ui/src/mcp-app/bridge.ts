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
 * **This is the only way a URL is ever produced in this frame, and that is the point.**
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
 * Pull the payload out of a tool-result notification. The host may hand it over as
 * structured content or as the `_meta`-referenced view; both are read, neither is
 * required.
 */
export function payloadOf(msg: RpcMessage): unknown {
  const params = isObj(msg.params) ? msg.params : {};
  if (isObj(params.structuredContent)) return params.structuredContent;
  if (isObj(params.result)) {
    const r = params.result;
    if (isObj(r.structuredContent)) return r.structuredContent;
  }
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
    const msg: unknown = ev.data;
    if (!isToolResultNotification(msg)) return;
    render(readPayload(payloadOf(msg), openLink));
  };

  window.addEventListener('message', onMessage);
  post({ jsonrpc: '2.0', id: nextId++, method: 'ui/initialize', params: {} });
  return () => window.removeEventListener('message', onMessage);
}
