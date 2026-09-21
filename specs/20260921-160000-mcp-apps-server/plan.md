# Implementation Plan: Landfall's tools render as MCP Apps

**Branch**: `20260921-160000-mcp-apps-server` | **Spec**: `spec.md` | **Research**: `research.md`
**Input**: §7 of `specs/20260921-widget-review/review.md`, corrected by research R1 to R8.

## Summary

Landfall's hosted MCP connector gains a UI resource: one self-contained HTML document that renders
the incident's real widget cards with Landfall's own renderers, referenced from the tool definitions
that carry widget data. Every tool result keeps its text unchanged, so a host without the extension
sees exactly what it sees today.

No client-capability inspection, no transport change, no third-party `ui://` hosting anywhere, and
no change to the suggest-only guarantee, the comms gate or the widget mutation guard.

## What the research changed

| The review said | What the source says |
|---|---|
| Check client capabilities and fall back to text | The connector builds a **new stateless `Server` per HTTP request**, so `getClientCapabilities()` is `undefined` during `tools/call`. Fallback is made structural instead: the text always ships. |
| Put it behind "the artifact viewer's rules (isolated origin, `resourceDomains`…)" | `resourceDomains` exists nowhere in this repo. The artifact CSP is `default-src 'none'; …; sandbox`, which forbids scripts outright. An MCP App is a **new** execution surface, not that one with different bytes. |
| Four named tools get a UI version | Three of the four carry **no widget data at all**; the reader port has no widget surface. That fold and read is the largest piece of the work. |
| "Cheap" | core-api cannot compile TSX, `ToolResult` is closed, and the redaction path throws on any 64-plus hex run, which serialized HTML can easily contain. |
| The Go CLI is a follow-up PR | Its MCP server is hand-rolled, pins an old protocol revision, and has no `_meta` or resources support. Out of scope, recorded. |

## Technical Context

**Language**: TypeScript 5, strict. **Runtime**: Node 20 (server), a browser iframe (the document).
**New dependencies**: one, and it needs an argument. Producing a single self-contained HTML file
from a Vite build is not something the workspace can do today (no `vite-plugin-singlefile`, no
existing inliner). The plan writes ~40 lines of post-build inlining instead of adding a plugin,
because the output is one script and one stylesheet and the repo's precedent is to hand-roll small
build steps (`apps/docs/scripts/prerender.mjs`). **So: no new dependency.**
**Testing**: Jest per project. The document is asserted as a built artifact (no external origin, no
`fetch`, size bound) and its renderer is tested through the existing string-render path.
**Constitution gates**: the new-integration rule does not apply; no external integration is added.
Buy-over-build is addressed above and in R5.

## Phase ordering

### Phase 1 — the canvas fold and the reader surface (blocking)

`apps/core-api`. The part the review missed.

- `dashboards/canvas-fold.ts`: a pure `foldCanvas(events)` over an incident's widget events,
  built and tested exactly like its single-widget sibling `widget-detail.ts`. It yields the
  validated `{ id, type, title, data, entity? }` set, with no renderer and no DOM.
- The reader port gains one read returning that set, tenant-scoped through the same path every
  other read uses. It goes through the existing redaction, like every other view.
- `get_incident_status` carries the widgets. Its existing text is unchanged.

### Phase 2 — the document

`libs/warroom-ui` gains a standalone entry, and a build target produces one HTML file.

- An entry that mounts a minimal read-only root: the cards, nothing else. No room shell, no
  chat, no live refresh, no brush, no menu. It receives a payload and draws it.
- A Vite build aliased the way `apps/edge/electron.vite.config.ts:197-255` already does it, in
  **array form and ordered**, because the object form prefix-rewrites deep CSS imports and breaks
  the build. Every transitive `@landfall/*` hop needs its own alias; react and react-dom need
  `dedupe`.
- A post-build step inlines the one script and the one stylesheet, and asserts the result names no
  external origin. Fonts are deliberately not inlined (R6).
- The document is committed as a generated module exporting the string, with a drift test, the
  `widget-type-table.cjs` pattern.

### Phase 3 — the protocol surface

`libs/mcp-gateway` and `apps/core-api/src/mcp-gateway`.

- `ToolResult` gains an optional `_meta`, attached at the envelope **outside** `serializeToolResult`,
  so the document never passes through the redaction assertion that throws on hex runs (R4).
- A resource catalogue with one entry, `ui://landfall/canvas.html`.
- `resources/list` and `resources/read` handlers, and the hand-written `mcp-sdk.d.ts` grown to
  declare the schemas and any `Server` members they need. That file exists because the repo compiles
  with classic module resolution and cannot read the SDK's `exports` map.
- `_meta.ui.resourceUri` on the tool definitions that carry widget data.

### Phase 4 — the UI side of the protocol

The document speaks the minimum: `ui/initialize`, then receives
`ui/notifications/tool-result`, and sends `ui/open-link` when a card is clicked. It calls no tool,
requests no display mode it does not need, and never touches the network. Everything it renders
comes from the payload the host hands it.

### Phase 5 — verification

Unit suites, typecheck, the artifact assertions, and the verification record.

## Risks, and what is done about each

| Risk | Response |
|---|---|
| The redaction path throws on HTML containing a long hex run. | The document never enters that path: `_meta` at the envelope, bytes via `resources/read`. A test feeds a document containing a 64-hex string and asserts no throw. |
| A stale generated document ships. | A drift test re-renders and compares, the pattern already used for the widget type table. |
| The Vite alias trap silently rewrites CSS paths. | Array form, ordered, copied from the Edge config with its comment carried over. |
| The document grows without bound. | A size assertion in the drift test, borrowing the artifact policy's 5 MiB sensibility with a much tighter bound. |
| Scope creep into the portable-dashboard vision. | Explicit non-goal in the spec. This renders what Landfall already has; authoring from outside is a different feature with per-viewer resolution guarantees a frozen document cannot make. |
| A new `libs/warroom-ui/src/api` function would break the Edge proxy allow-list. | This feature adds none. Checked before pushing, the standing rule since phases 1 and 3. |

## Constitution check

- **Buy over build**: a single-file bundler plugin was considered and rejected for ~40 lines of
  post-build inlining, consistent with `apps/docs/scripts/prerender.mjs`. Recorded in R5.
- **Security first-class**: the document declares no external origin, runs only its own bundled
  script, renders every string as text through the existing closed contracts, and offers one
  outward action. No `tools/call` bridge, no network, no write path.
- **Event-sourced truth**: the canvas fold is a projection over existing timeline events. No new
  event type.
- **Human in the loop / suggest only**: untouched. The document cannot approve, execute or change
  anything.
- **Test-backed delivery**: the fold, the reader read and the protocol handlers are unit tested; the
  built document is asserted structurally.
