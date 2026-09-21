# Research: Landfall's tools render as MCP Apps

Every claim below was checked against the live source. The review's §7 recommendation is sound in
direction and wrong in several specifics, and three of the corrections change what gets built.

## R1. The review's "cheap" does not survive contact, and one named premise is simply absent

§7 says: "An MCP-App version renders the same closed widget spec with the same `libs/warroom-ui`
bodies… Because the UI only ever receives Landfall's validated widget JSON, it adds no new trust
surface". The second half is right. The first half hides most of the work, and the security framing
around it is wrong:

> "If a hosted app is ever wanted, put it behind the artifact viewer's rules (isolated origin,
> `resourceDomains` only, no `connect-src`, no `tools/call` bridge)"

**`resourceDomains` appears nowhere in this codebase.** The only occurrence of that word in the repo
is inside the review document itself. The artifact viewer's real posture is stricter and simpler
(`apps/core-api/src/artifacts/artifacts.controller.ts:82-93`):

```ts
res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; form-action 'none'; sandbox");
```

`sandbox` with no `allow-scripts` forbids scripts **entirely**, and `libs/artifacts/src/types.ts:12-16`
routes HTML to a `sandboxed-iframe` described as "rendered inertly… no scripts, no same-origin".

This matters because it means **a Landfall MCP App is not the artifact path with different bytes**.
MCP Apps requires the iframe to run JavaScript and speak JSON-RPC over `postMessage`. It is a new
execution surface: Landfall's own code, running scripted, inside a third-party host's iframe. The
plan treats it as such rather than borrowing an inapplicable precedent.

## R2. Capability negotiation as the review describes it CANNOT work here, and does not need to

§7: "Capability negotiation is graceful (servers check
`capabilities.extensions["io.modelcontextprotocol/ui"]` and fall back to text)".

**It cannot.** `apps/core-api/src/mcp-gateway/mcp-gateway.service.ts:253` constructs a **brand-new
`Server` per HTTP request**, inside `handleMcpRequest`, torn down on `res.on('close')` (`:301-304`),
with `sessionIdGenerator: undefined` (stateless). In the SDK, `_clientCapabilities` is assigned only
inside `_oninitialize` (`server/index.js:272`) and read by `getClientCapabilities()` (`:286`). A
stateless `tools/call` POST carries no `initialize`, so on that instance `getClientCapabilities()`
returns `undefined`. Making it work would mean persisting negotiated capabilities out of band or
making the transport stateful, which is a transport redesign.

**And none of that is necessary, because the protocol makes fallback structural.** A tool declares
its UI on its own definition, as `_meta.ui.resourceUri`, and a tool result carries its text content
as it always did. A host that does not implement the extension ignores an unknown `_meta` key and
renders the text. A host that does implement it renders the resource.

**Decision**: this feature never inspects client capabilities. Every tool result keeps its full text
content unchanged, and the UI is additive. That is a better design than the review's, it removes the
only genuine blocker, and it makes the graceful-fallback requirement testable by asserting the text
is unchanged rather than by simulating a host handshake.

## R3. Three of the four named tools have no widget data at all

§7 names `get_incident_status`, `get_manager_brief`, `get_investigation_summary` and
`describe_widget_types`. Only the last has anything widget-shaped, and what it has is the
**catalogue**, not cards: `libs/mcp-gateway/src/mapping.ts:195-198` returns
`{ types: catalogForAgents() }`, which is per-type reference metadata
(`libs/widget-catalog/src/catalog.ts:45-57`).

The `IncidentReader` port (`libs/mcp-gateway/src/types.ts:718-743`) has `status`, `summary`,
`managerBrief`, `openDecisions`, `sharedContext`, `getOrgHistory`, `listClosed`, `queryMemory` —
**and nothing that returns a widget**. So "render the actual canvas widget cards" requires new
reader surface and a new projection. The review does not mention this and it is the largest single
piece of the idea.

There is a server-side precedent for the fold: `apps/core-api/src/dashboards/widget-detail.ts:95`
`foldWidgetDetail(events, widgetId, executorKind)` is a pure fold over timeline events for ONE
widget. The browser's whole-canvas equivalent is `libs/warroom-ui/src/widgets/projectWidgets.ts:41`,
which core-api cannot import (see R5). The canvas fold therefore lives beside `widget-detail.ts`,
built the same way and tested the same way.

## R4. `ToolResult` is closed, and the redaction path will throw on HTML

`libs/mcp-gateway/src/types.ts:365-368`:

```ts
export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}
```

No `_meta`, no index signature, no resource content type. `ok()` (`mapping.ts:54-61`) is the only
exit and every result goes through `serializeToolResult`.

**And that path is a landmine for HTML.** `libs/mcp-gateway/src/redact.ts:78` defines
`OPAQUE_TOKEN_RE = /\b(?:lf_mcp_[A-Za-z0-9_-]{20,}|[A-Fa-f0-9]{64,})\b/` and `serializeToolResult`
(`:164-168`) **throws** `RedactionViolation` on a match. Any 64-plus hex run in serialized HTML — a
subresource integrity hash, a content address, a hashed asset name — would trip it.

**Decision**: the HTML never travels inside a serialized view. `_meta` is attached at the
`ToolResult` envelope, outside `serializeToolResult`, and the document itself is served through
`resources/read`. That is also the shape the extension wants, so the constraint and the protocol
agree.

Good news on the SDK side, verified in the installed copy of `@modelcontextprotocol/sdk` 1.29.0
(pinned at `apps/core-api/package.json:41`): `ToolSchema` carries an optional `_meta`, every result
schema carries `_meta`, both client and server capability schemas carry `extensions`, and the
resource request schemas all exist. The protocol support is real.

## R5. core-api cannot compile the renderers, so the document is a generated artifact

- `tsconfig.base.json:6` is `"lib": ["ES2023"]` — no `DOM`, no `jsx`.
- `apps/core-api/tsconfig.app.json` includes `src/**/*.ts` only — no `.tsx`.
- core-api builds with `@nx/webpack`, `compiler: "tsc"`, target node, no asset copying.

So the HTML must arrive **pre-built**. The repository already has exactly this pattern and a test
that enforces it: `libs/widget-catalog/src/widget-type-table.cjs` is a generated file whose header
says "GENERATED FILE — DO NOT EDIT BY HAND", regenerated by a script, with `test/drift.spec.ts`
re-rendering it and asserting the committed copy matches. The MCP App document follows it.

**The bundle itself is feasible and there is a precedent for the hard part.**
`apps/edge/electron.vite.config.ts:197-255` already bundles `@landfall/warroom-ui` **from TypeScript
source** in a second, non-`apps/web` Vite build, and records the trap verbatim: the alias must be in
array form and ordered, because the object form does prefix replacement and rewrote deep CSS imports
into `…/src/index.ts/src/ds/base.css`. Every transitive `@landfall/*` hop needs its own alias, and
`react`/`react-dom` need `dedupe`.

The widget bodies' own dependency surface is small: `react`, the design-system primitives, the
type-only catalogue import, and the hand-rolled `viz/*` files. Nothing in the card path reaches
react-query, socket.io, zustand, livekit or the drag-and-drop library — those belong to the room
shell, not the cards.

## R6. The document will not look pixel-identical to the canvas, and the spec says so

Two facts make "the actual canvas widget cards" an overstatement unless qualified:

- **Fonts are 1.6 MB.** Nine Ploni faces under `libs/warroom-ui/src/ds/assets/fonts/`. Base64 in one
  HTML document is roughly 2.1 MB, for a panel inside somebody else's chat window.
- **CSS is token-dependent and large.** `widgets.css` is 1208 lines with 183 `var(--…)` references
  into `ds/tokens.css` (223) and `ds/ds.css` (786). All of it, or a curated subset, has to be
  inlined.

**Decision**: inline the tokens and the card styles, drop the bundled fonts for a system stack, and
state the consequence rather than implying pixel parity. The cards carry the same layout, the same
colours, the same tones and the same data; the typeface is the host's. A 2 MB font payload in a chat
panel is the wrong trade.

## R7. The Go CLI is not a follow-up PR, it is a project

§7: "The Go CLI (`landfall serve`) is the same story for local hosts, as a follow-up PR."

The submodule is initialised (`v0.8.10`). Its MCP server is **hand-rolled and dependency-free**:
`external/landfall-cli/internal/mcp/server.go:1-8` says "a minimal, dependency-free MCP server over
stdio". There is no MCP library in `go.mod`. The protocol version is **pinned, not negotiated**
(`server.go:20-22`, `"2024-11-05"`). `grep "_meta"` across the Go source returns nothing, the `Tool`
struct is closed (`server.go:27-32`) with no annotations and no `_meta`, and there is no resources
support of any kind.

So a UI extension there means implementing `resources/*`, `_meta`, capability handling and a newer
protocol revision in a hand-written JSON-RPC server. Out of scope here, recorded honestly.

**Unrelated real drift found while checking, worth reporting**: `external/landfall-cli/internal/tools/tools.go:50`
hardcodes seven widget types (`stat, chart, table, logView, timeline, geo, codeFinding`) against the
server's nine — `events` and `graph` from feature 20260921-140000 are missing. Its comment claims
"Kept in the same order as the server's list", which is no longer true. The monorepo's drift test is
one-directional (the CLI's enum must be a subset), so nothing catches it.

## R8. What the repo forbids, which the document must honour

- `libs/widget-catalog/src/types.ts:1-6`: contracts are closed, "every string is treated as text by
  the renderers (never markup)… so a producer cannot smuggle fields toward the DOM".
- **No `dangerouslySetInnerHTML` exists in the product.** Four hits repo-wide, all prohibitions or a
  test asserting escaping.
- `libs/artifacts/src/policy.ts:11-28` is deny-by-default with a 5 MiB cap and **excludes SVG**
  deliberately, "for a smaller attack surface (it can carry script)". Our document inlines SVG that
  our own renderers emit, which is a different thing from accepting SVG from a producer, but the cap
  is a useful sanity bound to borrow.

The document Landfall ships must therefore: declare no external origin at all, run only its own
bundled script, render every string as text through the same renderers, and offer exactly one
outward action (`ui/open-link` into Landfall). No `tools/call` bridge, no network, no write path.
