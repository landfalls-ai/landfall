// ui-resource.ts — the UI resources Landfall's connector serves
// (feature 20260921-160000, MCP Apps / SEP-1865; two more frames in
// specs/20261008-150000-edge-components, FR-10).
//
// A tool whose result a frame can draw points at its resource through
// `_meta.ui.resourceUri`. A host that implements the extension reads it and renders
// the cards in a sandboxed iframe; a host that does not ignores the metadata and
// renders the tool's text, which every result still carries in full. That is why
// fallback here is structural rather than negotiated: the server never inspects the
// client, it only DECLARES its own support (see `research.md` R2 — concluding that no
// capability work was needed at all would have shipped a feature no host ever rendered).
//
// Each document is a generated artifact, built from `libs/warroom-ui`'s own
// renderers, because core-api cannot compile TSX. One document per URI: core-api's
// `resources/read` looks the URI up and serves that frame's bytes, never another's.
// Their bytes never travel through the tool-result serializer.

/** The incident canvas: `get_incident_status`. Stable: hosts may cache by it. */
export const UI_CANVAS_URI = 'ui://landfall/canvas.html';

/** The incident switchboard: `list_incidents` (specs/20261008-150000-edge-components FR-10). */
export const UI_INCIDENTS_URI = 'ui://landfall/incidents.html';

/** The room card: `get_room` (specs/20261008-150000-edge-components FR-10). */
export const UI_ROOM_URI = 'ui://landfall/room.html';

/**
 * The `_meta` keys each frame reads its data from. Namespaced to Landfall's own
 * domain because the specification reserves `modelcontextprotocol.io/` prefixes.
 * `libs/warroom-ui/src/mcp-app/bridge.ts` repeats these literals (the two packages
 * cannot import each other) and both sides assert them by value.
 */
export const UI_META_KEYS = Object.freeze({
  canvas: 'ai.landfalls/canvas',
  incidents: 'ai.landfalls/incidents',
  room: 'ai.landfalls/room',
} as const);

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
 * no network, no external resources, no elevated permissions. Anyone tempted to add a
 * field here should read the 20260921 spec's FR-002 and FR-005a first; this is not an
 * oversight to be tidied up.
 *
 * **The list was frozen at one entry until 2026-10-08, and adding two did not touch
 * either of those requirements** (specs/20261008-150000-edge-components, review
 * finding 4). What the freeze protected still holds for every entry, and the tests
 * assert it per URI:
 *
 *   - FR-002, self-contained: each document is folded into one file at build time,
 *     with the same no-external-origin and no-network checks the canvas always had
 *     (`apps/web/scripts/build-mcp-app.mjs`, `apps/core-api/test/mcp-app-document.spec.ts`).
 *     No entry declares a CSP allowance, so the host's default policy applies to all.
 *   - FR-005a, no identifiers in a frame: a frame draws only what a tool result hands
 *     it, and that payload passes `serializeToolMeta`, which drops `incidentId` by name
 *     and asserts no UUID survives. An incident is named by its display id ("Acme 42").
 *     The only outward actions are `ui/open-link` to a URL the frame builds from a
 *     server-supplied https base and validated slug, and `tools/call` of this
 *     connector's own read tools, which go through the same gates as any other call.
 *   - Read scope: `resources/list` and `resources/read` stay gated on `mcp:read`, the
 *     scope every tool these frames render requires.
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
  Object.freeze({
    uri: UI_INCIDENTS_URI,
    name: 'incidents',
    title: 'Open incidents',
    description:
      "The organization's ongoing incidents as cards: severity, status, how long each has been open and how many people are in it. Read-only.",
    mimeType: MCP_APP_MIME,
  }),
  Object.freeze({
    uri: UI_ROOM_URI,
    name: 'room',
    title: 'War room',
    description:
      "One incident's room: status, focus, what is established and what is still open, who is in it, their latest contributions and the recent timeline. Read-only.",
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
