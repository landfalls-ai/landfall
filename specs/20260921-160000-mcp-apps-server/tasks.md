# Tasks: Landfall's tools render as MCP Apps

**Input**: `specs/20260921-160000-mcp-apps-server/` (spec, plan, research R1–R11 including the
senior design review's six must-fix findings)
**Tests**: included (constitution VII).

Tasks marked **[blind]** guard something no test in this repository can observe (research R11). They
carry an assertion anyway, and the verification record states what the assertion does not prove.

## Phase 1: The protocol surface

- [ ] T001 **[blind]** `apps/core-api/src/mcp-gateway/mcp-gateway.service.ts`: declare
  `capabilities.extensions['io.modelcontextprotocol/ui']` **and** `capabilities.resources`, at
  construction, unconditionally. Both are required. Without the first, no conforming host renders
  anything; without the second, every request throws once T003 exists.
- [ ] T002 `apps/core-api/src/mcp-gateway/mcp-sdk.d.ts`: declare the resource request schemas and
  any `Server` members the handlers need. This file exists because the repo compiles with classic
  module resolution and cannot read the SDK's `exports` map.
- [ ] T003 `libs/mcp-gateway/src/ui-resource.ts` (NEW): the resource catalogue, one entry,
  `ui://landfall/canvas.html`, `mimeType: 'text/html;profile=mcp-app'`, **no resource-level
  `_meta.ui`** so the host's restrictive default applies, with a comment saying the omission is a
  decision. `ui-resource.spec.ts`.
- [ ] T004 `apps/core-api/src/mcp-gateway/mcp-gateway.service.ts`: `resources/list` and
  `resources/read` handlers, gated on the same read scope every tool requires. A test asserts an
  ordinary `tools/call` still succeeds with the handlers registered (the T001 regression).
- [ ] T005 `libs/mcp-gateway/src/types.ts` + `tools.ts`: `ToolDescriptor` gains an optional
  `uiResourceUri`; `ToolResult` gains an optional namespaced `_meta`.
- [ ] T006 `apps/core-api/src/mcp-gateway/mcp-gateway.service.ts:258-275`: carry `_meta.ui.resourceUri`
  through the `tools/list` mapping, which builds each tool literal field by field and would
  otherwise drop it silently.

## Phase 2: The document

- [ ] T007 `libs/warroom-ui/src/mcp-app/entry.tsx` (NEW): a read-only root rendering cards from a
  payload. **Configure a stub host before the first render** or the audit-trail and topology cards
  crash on an unconfigured host lookup inside the entity chip. Deep-import the card and the
  registry, never the widgets barrel. Import `ds/base.css`, `ds/tokens.css`, `ds/ds.css` and
  `widgets.css` explicitly; skip `ds/fonts.css`.
- [ ] T008 `libs/warroom-ui/vite.mcp-app.config.ts` (NEW): aliases in **array form and ordered**;
  `dedupe: ['react','react-dom']`; `assetsInlineLimit: 0`.
- [ ] T009 `libs/warroom-ui/scripts/build-mcp-app.mjs` (NEW): the ~40-line inliner, one script and
  one stylesheet into one document, emitting a generated `.ts` module exporting the string.
- [ ] T010 `libs/warroom-ui/test/mcp-app-drift.spec.ts` (NEW): the committed document is a fresh
  build; it names no external origin (no absolute URL, no `fetch`, no external `src`/`href`); it is
  under 400 KB.

## Phase 3: The canvas read

- [ ] T011 Lift the browser canvas projection into a package core-api already depends on, and
  re-export it from `warroom-ui` so nothing downstream changes. It is plain TypeScript; the obstacle
  was packaging. One fold, one drift test, rather than a second implementation.
- [ ] T012 The fold covers the real vocabulary: the eight `agent.widget.*` types **plus
  `widget.pinned`/`widget.unpinned`**. A fold that ignores pins shows a different canvas from the
  war room. Test with a pinned and an unpinned widget.
- [ ] T013 `libs/mcp-gateway/src/redact.ts`: `serializeToolMeta`, applying `maskRawIdentifiers`,
  then `redact`, then `assertNoRawIdentifiers`, the precedent already set for third-party provider
  payloads. **Test: a fold output carrying a real `sha256:` value is masked, not thrown on.**
- [ ] T014 `libs/mcp-gateway/src/types.ts`: the reader port gains a canvas read.
  `apps/core-api/src/mcp-gateway/incident-reader.ts`: derive the widget id set from the fold, then
  **delegate execution to the existing per-viewer batch**. Test: a query-backed widget arrives with
  series, not an empty frame; and the delegation is what preserves resolve-time entitlement.
- [ ] T015 `libs/mcp-gateway/src/mapping.ts`: `get_incident_status` carries the widgets and the UI
  reference. **Test: its text content is byte-identical to today's** (the structural-fallback
  guarantee).

## Phase 4: The UI side of the protocol

- [ ] T016 `libs/warroom-ui/src/mcp-app/bridge.ts` (NEW): `ui/initialize`, receive
  `ui/notifications/tool-result`, send `ui/open-link`. No tool calls, no network, no display-mode
  request. Pure functions for the message handling so it is testable without a frame.
- [ ] T017 **Every link target is constructed from Landfall's configured base URL**, never taken
  from the payload. A URL inside widget data renders as inert text. Test: an attacker-shaped
  `https://` value in widget data never reaches a link target.

## Phase 5: Verification

- [ ] T018 Typecheck and unit suites across the affected projects.
- [ ] T019 `apps/edge/test/proxy-allowlist.spec.ts`: confirm no new `libs/warroom-ui/src/api`
  function was added; add a row if one was. Standing check since phases 1 and 3.
- [ ] T020 `verification.md`, PR to `dev`, squash-merge on green. **State plainly what a live host
  would be needed to confirm** (research R11): that the extension declaration is honoured and that
  a real host renders the frame. Record the Go CLI follow-up and its widget-type drift.
