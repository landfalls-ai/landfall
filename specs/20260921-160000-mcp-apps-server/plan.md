# Implementation Plan: Landfall's tools render as MCP Apps

**Branch**: `20260921-160000-mcp-apps-server` | **Spec**: `spec.md` | **Research**: `research.md`
**Status**: revised after the senior design review, which returned six must-fix findings.
**Input**: §7 of `specs/20260921-widget-review/review.md`, corrected by research R1 to R11.

## Summary

Landfall's hosted MCP connector gains a UI resource: one self-contained HTML document that renders
widget cards with Landfall's own renderers, referenced from the tool definitions that carry widget
data. Every tool result keeps its text unchanged, so a host without the extension sees exactly what
it sees today.

No client-capability inspection, no transport change, no third-party `ui://` hosting, and no change
to the suggest-only guarantee, the comms gate or the widget mutation guard.

## What the reviews changed

The origin review was wrong on five points; my own first plan was then wrong on six more. Both sets
are recorded because each was a way to ship a green build that did nothing or did harm.

| Claim | What the source says |
|---|---|
| Check client capabilities and fall back to text | The connector builds a new stateless server per request, so the client's capabilities are absent during a tool call. |
| …therefore no capability work is needed | **Wrong, and fatal.** The extension is bilateral: the server must *declare* its own support or a conforming host ignores the UI metadata entirely. Declaring is stateless-safe; inspecting is impossible. |
| Register the resource handlers | **Throws on every request** unless the matching capability is declared too, including ordinary tool calls that have nothing to do with this feature. |
| Attach the payload outside the redaction gate | A non-sequitur once the document travels separately, and it would have made the widget payload the first-ever exemption to a gate whose design premise is that none exist. |
| A fold over timeline events yields the cards | **Charts come back empty.** A query-backed widget carries no data on the timeline; it is resolved per viewer through the credential wall. |
| One outward link is harmless | Asking the host to open a URL is egress on the frame's behalf, and widget data is agent-derived, so a payload URL is attacker-influenceable. |
| Put it behind the artifact viewer's rules | That CSP is `default-src 'none'` plus `sandbox`, which forbids scripts outright. This is a new execution surface. |
| Three named tools get a UI version | They carry no widget data at all; the reader port has no widget surface. |
| The Go CLI is a follow-up PR | Hand-rolled server, pinned old protocol, no `_meta`, no resources. |

## Scope: one feature, deliberately ordered

The design review made a fair case that this is two features, and that the canvas read is where
every remaining risk lives. I am keeping it as one, but **ordering it so the cut line is clean**:
the protocol surface lands first and is provable against payloads the connector already returns, and
the canvas read lands second. If anything has to be dropped, the first half stands alone and is
still better than text.

## Technical Context

**New dependencies**: none. The inliner is about forty lines over one script and one stylesheet,
consistent with the repo's habit of hand-rolling small build steps. (The forty lines are the
*inliner*; the entry, the host stub, the explicit CSS list and the alias config are separate work.)
**Testing**: Jest per project; the document asserted as a built artifact. Research R11 records what
this class of test structurally cannot catch.

## Phase ordering

### Phase 1 — the protocol surface, provable on its own

`libs/mcp-gateway` and `apps/core-api/src/mcp-gateway`.

- Declare `capabilities.extensions['io.modelcontextprotocol/ui']` **and** `capabilities.resources`,
  unconditionally, at server construction. Both are required; the second is what stops every
  request throwing once a resource handler exists.
- A resource catalogue with one entry, served with `mimeType: 'text/html;profile=mcp-app'`, and
  **no resource-level `_meta.ui`**, so the host's restrictive default policy applies. That omission
  is a decision, commented as one.
- `resources/list` and `resources/read` handlers, gated on the same read scope every tool requires,
  even though the resource carries no tenant data today.
- Grow the hand-written `mcp-sdk.d.ts`, which exists because the repo compiles with classic module
  resolution and cannot read the SDK's `exports` map.
- `_meta.ui.resourceUri` on the tool descriptors that will carry widget data, **and** on the
  `tools/list` mapping site, which builds each tool literal field by field and would otherwise drop
  it silently.

### Phase 2 — the document

`libs/warroom-ui` gains a standalone entry; a build target produces one HTML file.

- A read-only root: cards, nothing else. No room shell, no chat, no live refresh, no menu.
- **Configure a stub host before the first render**, or the audit-trail and topology cards crash on
  an unconfigured host lookup inside the entity chip.
- Deep-import the card and the registry, never the widgets barrel, which drags in a store, the API
  layer and a markdown library.
- Import the four stylesheets explicitly and skip the font sheet.
- `assetsInlineLimit: 0`, or an inline SVG above the default limit emits as a separate file and
  breaks the no-external-origin guarantee.
- Aliases in **array form and ordered**; the object form prefix-rewrites deep CSS imports.
- Commit the result as a generated module with a drift test, the `widget-type-table.cjs` pattern,
  asserting no external origin and a 400 KB bound.

### Phase 3 — the canvas read, where the risk lives

`libs/mcp-gateway`, `apps/core-api`.

- **Lift the existing browser projection into a package core-api already depends on** and re-export
  it from `warroom-ui`, so there is one fold and one drift test rather than a second implementation
  that drifts. It is plain TypeScript; the obstacle was only packaging.
- Fold the real event vocabulary: the eight `agent.widget.*` types **plus pins**, or the card set
  differs from the war room's.
- **Derive the id set from the fold, then delegate execution to the existing per-viewer batch.**
  This is what makes charts render at all, and it preserves resolve-time entitlement instead of
  serving whatever was last written to the timeline.
- Add `serializeToolMeta` beside the existing redaction, applying the same mask, redact and assert
  steps, following the precedent already set for third-party provider payloads. The widget payload
  goes through the gate like everything else.
- `get_incident_status` carries the widgets; its text is unchanged.

### Phase 4 — the UI side of the protocol

`ui/initialize`, receive `ui/notifications/tool-result`, send `ui/open-link`. No tool calls, no
network, no display-mode requests it does not need.

**Every link target is constructed from Landfall's own public base URL.** A URL inside widget data
renders as inert text. Widget data is agent-derived from telemetry and repository integrations, so a
payload URL is attacker-influenceable, and inside somebody else's chat client an opened link is a
way to exfiltrate incident text or phish a responder.

### Phase 5 — verification

Unit suites, typecheck, artifact assertions, the verification record, and an explicit statement of
what could not be verified without a live host.

## Risks, and what is done about each

| Risk | Response |
|---|---|
| The feature silently no-ops because no host looks at the metadata. | Declare the extension capability; assert the declaration in a test. Recorded as unverifiable without a live host. |
| Every connector request 500s. | Declare `capabilities.resources` in the same edit as the handlers, with a test that a plain tool call still succeeds. |
| Charts render empty. | Delegate to the per-viewer batch; a test asserts a query-backed widget arrives with series. |
| The widget payload skips redaction. | It does not: `serializeToolMeta`, same three steps, and a test feeding a real `sha256:` value asserts it is masked rather than thrown on. |
| A payload URL becomes egress. | Links are constructed from the configured base URL only; payload URLs render as text; a test asserts an attacker-supplied URL never reaches a link target. |
| Two canvas folds drift. | One fold, lifted into a shared package, with a drift test. |
| A stale generated document ships. | Drift test re-renders and compares. |
| A new `libs/warroom-ui/src/api` function would break the Edge proxy allow-list. | This feature adds none; checked before pushing, the standing rule since phases 1 and 3. |

## Constitution check

- **Buy over build**: a single-file bundler plugin was considered and rejected for a small
  post-build inliner, consistent with the repo's existing prerender script.
- **Security first-class**: the document declares no external origin, runs only its own bundled
  script, renders every string as text through the closed contracts, constructs its one outward link
  itself, and passes its payload through the same redaction as every other result.
- **Event-sourced truth**: the canvas read is a projection over existing events plus the existing
  per-viewer executor. No new event type.
- **Human in the loop / suggest only**: untouched.
- **Test-backed delivery**: every pure function unit tested; the built document asserted
  structurally; the limits of that coverage stated rather than implied.
