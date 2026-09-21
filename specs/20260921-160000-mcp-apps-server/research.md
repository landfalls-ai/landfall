# Research: Landfall's tools render as MCP Apps

Every claim below was checked against the live source. The review's §7 recommendation is sound in
direction and wrong in several specifics.

**Revision, after the senior design review (constitution v1.3.0).** That gate returned six must-fix
findings, and three of them were errors in THIS document that would have shipped a green build
doing nothing visible: R2 concluded no capability work was needed when the server must still
*declare* the extension or no conforming host looks at the metadata; the plan registered resource
handlers without declaring the matching capability, which throws on every request; and R4 argued a
real hazard in the wrong place and used it to justify the first-ever exemption to the redaction
gate, for the one payload that most needs it. Each is corrected below and marked. Two further
corrections: `resourceDomains` IS a real term from the extension, so R1 was wrong to dismiss it,
and R5 gave the wrong reason why the browser fold cannot be imported.

## R1. The review's "cheap" does not survive contact, and one named premise is simply absent

§7 says: "An MCP-App version renders the same closed widget spec with the same `libs/warroom-ui`
bodies… Because the UI only ever receives Landfall's validated widget JSON, it adds no new trust
surface". The second half is right. The first half hides most of the work, and the security framing
around it is wrong:

> "If a hosted app is ever wanted, put it behind the artifact viewer's rules (isolated origin,
> `resourceDomains` only, no `connect-src`, no `tools/call` bridge)"

**Correction, from the design review**: `resourceDomains` is a real term. It is the extension's own
resource-level CSP knob (`_meta.ui.csp.resourceDomains`), so the review was naming a protocol field
rather than inventing one, and dismissing it as fictional was wrong. What is true is narrower and
still load-bearing: the word appears nowhere in *this codebase*, and the artifact viewer the review
pointed at does not work the way it implies. The artifact viewer's real posture is stricter and simpler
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

**Correction, from the design review: half of that conclusion was fatal.** The extension is
*bilateral*. The client advertises its support during `initialize`, and **the server must advertise
its own** or a conforming host treats every tool as text-only and ignores the UI metadata
completely. The first draft of this section said "no capability work is needed", which would have
produced a feature that no host ever rendered, with every test passing.

The distinction that matters:

- **Inspecting** the client's capabilities is impossible here, for the per-request reason above, and
  is not needed.
- **Declaring** the server's own capability is both required and trivially safe, because the
  capabilities object is fixed when the server is constructed and returned from the initialize
  handler. A per-request server declares it identically every time, carrying no state.

**Decision**: the server unconditionally declares
`capabilities.extensions['io.modelcontextprotocol/ui']` alongside `tools`, and never reads the
client's. Every tool result keeps its full text content unchanged, so fallback stays structural and
testable by asserting the text is byte-identical.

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

### R3a. A fold alone renders EMPTY CHARTS. (New, from the design review, and it is the big one.)

The obvious implementation produces exactly the failure the feature exists to avoid.

**A query-backed widget carries no data on the timeline.** The merge rule is explicit at
`libs/warroom-ui/src/warroom/hooks/useLiveWidgets.ts:88-91`: no `moduleId` means the timeline
snapshot IS the data; a `moduleId` means the data must come from the batch. Charts are the
`moduleId` case. A fold-only payload therefore renders a chart card with no series, and US1's "they
read the chart" is a blank frame.

The batch is `DashboardsService.getWidgetsData`
(`apps/core-api/src/dashboards/dashboards.service.ts:186-243`), which re-executes each widget per
viewer from its signed module through the credential wall (`resolveOne`, `:275-295`).

**This is also the answer to the per-viewer question**, and the reason it is a fix rather than a
compromise. Delegating to `getWidgetsData` *preserves* the product's resolve-time, per-viewer
entitlement guarantee. A fold-only payload would have quietly replaced it with whatever the last
writer happened to put on the timeline, which is a security regression dressed as a simplification.

**Decision**: the reader read derives the widget id set from the fold, then delegates execution to
`getWidgetsData`. Nothing new is executed; two things that already exist are wired together.

### R3b. Reuse the browser's fold rather than writing a second one

The first draft said `projectWidgets.ts` is something "core-api cannot import (see R5)". The reason
given was wrong: that file is plain `.ts` with no JSX, no DOM and no React, only a type-only import.
The real obstacle is packaging, not compilation — `@landfall/warroom-ui` is browser-only by
construction and is not a core-api dependency.

So the fix is to lift the projection into a package core-api already depends on and have
`warroom-ui` re-export it, giving **one** fold with **one** drift test. Writing a second
canvas-membership fold beside `widget-detail.ts` would deliberately create the exact class of
duplication R7 reports as an actual live bug elsewhere in this repository.

**And the event vocabulary in the first draft was wrong.** There is no `widget.created/updated/removed`.
The real set is eight `agent.widget.*` types (`libs/contracts/src/dto/agent.ts:143-147`) plus
`widget.pinned` and `widget.unpinned` (`libs/contracts/src/dto/incidents.ts:30-31`), the latter
folded browser-side at `libs/warroom-ui/src/warroom/pins.ts:13-16`. **A fold that ignores pins shows
a different canvas from the war room**, which contradicts the feature's own success criterion.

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

**Correction, from the design review: the hazard is real, the location was wrong, and the proposed
escape was worse than the problem.**

The two halves of the original decision did not connect. Once the document is served through
`resources/read`, which this plan already decided, **no HTML ever reaches `serializeToolResult`**, so
the stated reason to route around it had already evaporated. What would actually have travelled at
that envelope is the *widget payload*: chart series, table rows, log lines, entity keys, provenance.
Routing that around the gate would have dropped both of its layers, the key-shaped drop
(`tenantid`, `userid`, `incidentid`, `token`, `secret`, `credential`, `redact.ts:25-69`) and the
value-shaped assertion, for the one payload in this feature that most needs them. `mapping.ts:8-27`
states the gate's whole premise: every result passes through one function "so both layers are
applied exactly once and cannot be forgotten by a new capability". This would have been the first
exemption to a gate designed to have none.

**And the real tripwire is elsewhere.** `libs/dashboard-engine/src/signing/signing.ts:14` emits
`'sha256:' + …digest('hex')`, a 64-hex run, stamped onto `agent.widget.signed` and
`agent.widget.validated` and returned by the fold's sibling `foldWidgetDetail`
(`widget-detail.ts:166-183`). So a canvas payload carrying `sha256` and passing through `ok()`
throws `RedactionViolation` today. That is reproducible, and it is in the widget *metadata*, not in
any HTML.

**Decision**: the widget payload goes through redaction like everything else, via a
`serializeToolMeta` sibling in `redact.ts` that applies `maskRawIdentifiers` then `redact` then
`assertNoRawIdentifiers`. That is exactly the precedent `get_signal_catalog` and `query_signals`
already set for third-party payloads (`mapping.ts:296-304`), for the same reason: provider data
legitimately carries identifiers. The test is a fold output containing a real `sha256:` value,
asserted to be masked rather than thrown on. The document's bytes still travel by `resources/read`,
which is the shape the extension wants anyway.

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

## R9. The protocol details the first draft never named (new, from the design review)

Each of these is a way to ship something that type-checks and no host renders.

- The resource's `mimeType` MUST be `text/html;profile=mcp-app`.
- The tool metadata path is `_meta.ui.resourceUri`, with an optional `visibility` defaulting to
  `["model","app"]`.
- A result `_meta` key must be namespaced; `modelcontextprotocol.io/` prefixes are reserved.
- **Registering a `resources/*` handler without declaring `capabilities.resources` throws.** The
  SDK's `assertRequestHandlerCapability` raises "Server does not support resources"; and because
  handlers are registered per request inside the request path, this is not a startup failure a smoke
  test catches, it is a 500 on **every** connector request, including ordinary tool calls that have
  nothing to do with this feature. The capabilities field is typed loosely enough in the repo's
  hand-written declarations that the compiler will not save anyone.
- **The resource-level `_meta.ui` is deliberately omitted.** Not setting `csp.connectDomains`,
  `resourceDomains`, `frameDomains`, `permissions` or a `domain` is what leaves the host's
  restrictive default in force. That is a decision, recorded here so nobody later reads its absence
  as an oversight and "fixes" it.
- The host's default policy has **no `font-src` at all**, so a base64 font would be blocked outright.
  That independently confirms the decision to drop the bundled typefaces, on firmer grounds than
  payload size.
- `tools/list` builds each tool literal field by field
  (`apps/core-api/src/mcp-gateway/mcp-gateway.service.ts:258-275`), so a `_meta` added to the tool
  descriptor never reaches the wire unless that mapping is changed too.

## R10. Four concrete bundle traps (new, from the design review)

The first draft worried about the wrong things. Aliasing is simpler than feared: the card path
reaches exactly one `@landfall/*` package, so two alias entries plus a react dedupe suffice. The
Edge config's longer list exists for the panel's API hop, which cards never take. These are the real
traps:

1. **`EntityChip` throws when the host is unconfigured.** `libs/warroom-ui/src/ds/EntityChip.tsx:47`
   calls `warRoomHost()` during render, and `libs/warroom-ui/src/host.ts:178-183` throws when it has
   not been configured. `EntityChip` is rendered by both `EventsBody` and `GraphBody` — the audit
   trail and topology cards this feature leads with. The entry must configure a stub host before the
   first render or precisely those two cards crash.
2. **Do not import the widgets barrel.** `libs/warroom-ui/src/widgets/index.ts` pulls `WidgetMenu`
   into zustand and `ArtifactCard` into the API layer and a markdown library. Deep-import the card
   and the registry instead.
3. **An 11.5 KB inline SVG exceeds Vite's default inline limit** (`ds/AgentMark.tsx`), so it would
   emit as a separate file and break the no-external-origin guarantee. Set `assetsInlineLimit: 0`.
4. **The card path does not import its own CSS.** Only the barrel does. The entry must import
   `ds/base.css`, `ds/tokens.css`, `ds/ds.css` and `widgets.css` explicitly, and must skip
   `ds/fonts.css`.

Also corrected: the catalogue is a **value** import in three files, not the type-only import the
first draft implied, and with no `sideEffects: false` the whole catalogue barrel lands in the
bundle. It carries no dependencies, so this is a size note rather than a blocker. Realistic minified
single-file size is roughly 275 to 290 KB, of which react and react-dom are about 140 KB. The
spec's size criterion is therefore an asserted 400 KB rather than a sentiment.

## R11. What cannot be verified here, and must be said

Unit tests, typechecks and artifact assertions all pass whether or not a host ever renders the
frame. The two failures most likely to ship — not declaring the extension, and throwing on every
request by registering a handler without its capability — are exactly the class no test in this
repository can see. A live check against a named host is owed, and the verification record says so
rather than implying coverage it does not have.
