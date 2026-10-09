// ui-resource.ts — the one UI resource Landfall's connector serves
// (feature 20260921-160000, MCP Apps / SEP-1865).
//
// A tool that carries widget data points at this resource through
// `_meta.ui.resourceUri`. A host that implements the extension reads it and renders
// the cards in a sandboxed iframe; a host that does not ignores the metadata and
// renders the tool's text, which every result still carries in full. That is why
// fallback here is structural rather than negotiated: the server never inspects the
// client, it only DECLARES its own support (see `research.md` R2 — concluding that no
// capability work was needed at all would have shipped a feature no host ever rendered).
//
// The document itself is a generated artifact, built from `libs/warroom-ui`'s own
// renderers, because core-api cannot compile TSX. Its bytes never travel through the
// tool-result serializer; they are served here, by `resources/read`.

/** The one resource URI. Stable: hosts may cache by it. */
export const UI_CANVAS_URI = 'ui://landfall/canvas.html';

/**
 * The extension's required media type. A plain `text/html` is NOT enough — the
 * `profile=mcp-app` parameter is what tells a host this document speaks the UI
 * protocol rather than being an inert page.
 */
export const MCP_APP_MIME = 'text/html;profile=mcp-app';

/** The capability key a server declares to opt into the extension. */
export const UI_EXTENSION_KEY = 'io.modelcontextprotocol/ui';

export interface UiResourceDescriptor {
  uri: string;
  name: string;
  title: string;
  description: string;
  mimeType: string;
}

/**
 * The catalogue `resources/list` returns.
 *
 * **There is deliberately no resource-level `_meta.ui` here, and that omission is the
 * security decision.** The extension lets a resource widen its own policy with
 * `csp.connectDomains`, `csp.resourceDomains`, `csp.frameDomains`, `permissions` and a
 * `domain`. Declaring none of them leaves the host's restrictive default in force:
 * no network, no external resources, no elevated permissions. Landfall's document needs
 * none of that — it is entirely self-contained and its only outward action is asking
 * the host to open a Landfall page. Anyone tempted to add a field here should read
 * `spec.md` FR-002 and FR-005a first; this is not an oversight to be tidied up.
 */
export const UI_RESOURCES: readonly UiResourceDescriptor[] = Object.freeze([
  Object.freeze({
    uri: UI_CANVAS_URI,
    name: 'canvas',
    title: 'Incident canvas',
    description:
      "The incident's widget cards, rendered by Landfall's own renderers: charts, tables, logs, timelines, maps, audit trails and topology. Read-only.",
    mimeType: MCP_APP_MIME,
  }),
]);

/** The descriptor for a URI, or undefined for anything this server does not serve. */
export function uiResourceFor(uri: string): UiResourceDescriptor | undefined {
  return UI_RESOURCES.find((r) => r.uri === uri);
}

/**
 * The `_meta` a tool result carries so a host knows which resource renders it.
 * Namespaced under Landfall's own domain: the specification reserves
 * `modelcontextprotocol.io/` prefixes, and `ui` is the extension's own agreed key.
 */
export function uiMetaFor(uri: string = UI_CANVAS_URI): { ui: { resourceUri: string } } {
  return { ui: { resourceUri: uri } };
}
