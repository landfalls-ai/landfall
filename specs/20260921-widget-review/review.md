# Canvas widget review and proposals (2026-09-21)

Worktree: `.claude/worktrees/widget-review` (branch `worktree-widget-review`). Read-only review; no product code changed.
Companion artifact: published from this session (see the chat message for the link).

## 1. What exists today

Seven closed widget types, one source of truth (`libs/widget-catalog/src/types.ts:8`):
`stat`, `chart`, `table`, `logView`, `timeline`, `geo`, `codeFinding`. Each is a `WidgetTypePlugin`
(`libs/widget-catalog/src/plugin.ts:48`) with a closed hand-written validator, a per-type body in
`libs/warroom-ui/src/widgets/bodies.tsx`, hand-rolled SVG (no chart library, rejected on purpose in
canvas-widgets-v3 R1), and a tokenised palette (`--viz-*`) validated for contrast and CVD in light and dark.

Three "virtual" widgets ride on those types: `w-status` (logView), `w-remediation` (logView with a footer),
`w-error-budget*` (stat). Layout is a flex-wrap wall with dnd-kit reorder and a corner resize grip; the layout
and the time window are per-viewer localStorage, never server state.

Interactions that exist: chart crosshair tooltip, map point tooltip, table show-all, per-card refresh
(re-queries the whole canvas), expand (a 96vw modal), pin/unpin for edge widgets, version history,
drag-reorder, drag-resize, flash-from-chat, quarantine flag.

Interactions that do not exist anywhere (verified by grep): brush or zoom on any chart, click on any data
mark, drill-down, cross-filter, a per-widget menu, a details or provenance panel, remove/hide widget,
per-widget time window control, legend toggle, any "ask about this widget" hook back into chat. The card
head is a flat row of glyph buttons (`WidgetCard.tsx:182-203`).

Time is canvas-wide (`libs/widget-catalog/src/window.ts`, `canvasView.ts`): presets plus a custom range,
one batched `POST widgets/data` per cycle, keyed cache `widgetId|windowKey`. A widget may carry a default
window from its build request, but the toolbar window overrides it on every refresh
(`dashboards.service.ts:213`).

Provenance captured on `agent.widget.executed`: `{source, operation, resource, moduleId, sha256,
connectionId, fetchedAt, window}`; the signed scope also carries the verbatim provider `params`,
`account`, `connection`, `groupBy`. The UI surfaces only a source glyph and one line
(`✦ executed · from: <resource>`). `resource` is a bare string; `EntityRef` exists in `libs/signals` and
in `libs/triggers` (two independent definitions) but no widget references either, and no resource page
exists. `libs/architecture-map` is a real node/edge graph (`depends_on`) rendered as two flat lists on the
org page; it never reaches the canvas.

Security coverage: GuardDuty, Security Hub, WAFv2, Cortex XDR, CloudTrail lookup exist as sources, all
filed under `kind: 'changes'`. The SDK has four kinds (`metrics | logs | changes | chat`); no `events`,
`findings`, `graph` or `traces` kind. Only Cortex XDR can open an incident. Nothing draws a topology.

MCP UI: absent. Zero `@mcp-ui/*` deps, no `ui://` resource served or consumed. The only `ui://` string
in the repo is Grafana's own MCP server advertising it inside a captured fixture; the MCP source plugin
ignores `_meta`. The artifact viewer is a script-less `sandbox=""` iframe, documented as "never an
execution channel".

## 2. Verdict

The catalog is small, honest and hard to abuse. That is a strength worth protecting. What it lacks is not
more chart types first; it lacks *interaction* and *identity*: you cannot ask a widget what it is looking at,
narrow its time, or go from it to the thing it describes. The proposals below are ordered accordingly.

## 3. Proposal A: interactive time (brush to zoom)

Goal: drag across any time-axis widget to select a range; the selection becomes the time window.

Mechanism (all client side, reuses the existing re-query path):
- `TimeSeriesChart` already maps pointer x to time (`onMove`, `:135-154`). Add `onPointerDown`/`Up`
  capturing a `[t0, t1]` span, drawn as a translucent `<rect>` between `PAD.t` and `PAD.t+ih`. A drag under
  ~6px or ~30s stays a hover, so tooltips are unaffected.
- Emit `onRangeSelect({from, to})` up through `ChartBody` to `WidgetCard`. Same hook on `TimelineBody`
  (events have `t`) and on the stat sparkline (`spark` has no timestamps today; give `StatData.spark` an
  optional `sparkFrom/sparkTo` pair so it can be mapped, or leave stat out of v1).
- The selection is applied through a new **per-widget window override** in `canvasView` state:
  `overrides: Record<widgetId, TimeWindow>`. `useLiveWidgets` groups widgets by resolved window and issues
  one batched call per distinct window (today: exactly one). Server side, `POST widgets/data` accepts an
  optional `windows: Record<widgetId, {from,to}>`; `resolveOne` prefers it over the batch window. The
  `widgetId|windowKey` cache key already isolates the data.
- A small bar appears in the card head: `⟲ 14:02–14:19` with a "back" chip. Escape or the chip restores
  the canvas window. A second control, "apply to canvas", promotes the range to the toolbar window so
  every card follows (this is the common SRE gesture: find the spike, then look at everything else in it).
- Zoom is bounded by the existing `parseWindow` rules (7d cap, no future) and by `stepForWindow`, so a
  narrow brush automatically re-queries at finer resolution rather than stretching the same 120 points.
- Keyboard: arrow keys move a focused crosshair; Shift+arrows extend a selection; Enter applies.
- Record nothing on the timeline. Zoom is a viewer's lens, not incident truth, matching how layout and
  window are treated today. A brush that a person wants to share becomes a chat line ("look at 14:02–14:19",
  clickable, sets the same override for the reader).

Hazard to design around: `refetchInterval` while live. A brushed widget with a fixed `{from,to}` is no
longer sliding; the badge should read `snapshot` for that card (the badge logic already distinguishes
`sliding`).

## 4. Proposal B: card menu, info view, cleaner face

Goal: the card on the wall shows title, body and one status glyph. Everything else moves behind one `⋯`.

Face (clean): drag handle appears on hover only; title; one status dot (live / snapshot / stale / building /
failed, tooltip carries the words); `⋯`. Remove the window chip, the source glyph, `pinned`, the refresh
button, and the provenance line from the resting face. They all return inside the menu or the info view.

Menu (`⋯`, a real `role="menu"` popover; the design system has no popover today, only `Modal`):
- Info (opens the info view)
- Zoom out / Apply this range to canvas (only while a brush override is active)
- Refresh
- Expand
- Pin to canvas / Unpin (edge widgets)
- Copy link to widget (a `#w=<id>` anchor; the flash-from-chat path already scrolls to a card)
- Ask Beacon about this widget (prefills the composer with `@widget:<id>`; see Proposal E)
- Hide (viewer-local, reversible from a "hidden (n)" chip in the toolbar; not a timeline event, so it does
  not collide with `agent-no-widget-mutation.spec.ts`, which guards agent and edge inputs, not the viewer)

Info view: a right-docked panel (new `ds/SidePanel`, 380px, pushes the wall rather than covering it;
falls back to the existing `Modal` under 900px). Sections, all from data already on the wire:
1. What it shows: title, type, purpose from the catalog entry, rationale from `agent.widget.requested`.
2. Resource: the `resource` string, resolved to an entity chip when Proposal C lands (kind, id, links).
3. Query: source, operation, connection/account, the signed `params` pretty-printed, window, groupBy,
   step. Copy-as-JSON button. This is the "show me exactly what the agent asked for" view that today
   requires reading the timeline.
4. Freshness and trust: fetchedAt, cache age, sliding or fixed, quarantine state, `sourceSeqs` with
   links into the timeline, who created it (agent or `attribution`).
5. Data: the rendered payload as a table (series → rows, events → rows), with "download CSV".
6. Versions: the existing `versions` list moves here.
7. Build: moduleId, sha256, executor kind, last `pluginCalls[]` with `partial` flags.

Every one of these fields already exists in `agent.widget.validated` / `.executed` or in
`WidgetDataResult.provenance`; the work is projection (`projectWidgets.ts`) and one `GET
widgets/:id/detail` that returns the validated event plus the last render provenance.

## 5. Proposal C: a resource identity on every widget

The blocker for "all widget info on the resource" is that `resource` is a string. Proposal:
- Unify the two `EntityRef` shapes (`libs/signals/src/model/entity.ts:16`, `libs/triggers/src/provider.ts:133`)
  into one contracts type: `{kind, id, label?, provider?, account?, region?, relations?}` with an open
  `kind` vocabulary seeded by what plugins already name (service, host, pod, log_group, distribution,
  target_group, web_acl, detector, iam_principal, ip, domain, repo).
- Plugins return `entity` on every operation result (optional at first). `mapWidgetRequest` copies it onto
  `agent.widget.validated`. The info view renders it, and the entity chip links to a **resource page**
  under the org: `/o/:slug/resources/:kind/:id`, which lists every widget, finding, alert, architecture
  element and past incident that referenced it. Org memory already flattens architecture into prose
  entries keyed `arch:`; the same keys give the resource page its history for free.
- Cross-highlight: hovering a resource chip dims cards that do not share the entity. Cheap, no data
  fetch, and it is what "topology" feels like before a graph exists.

## 6. Proposal D: new widget types

Ordered by value to security incidents and by fit with the closed-contract rule. Each is one
`WidgetTypePlugin` + validator + body + snapshot regeneration (five edits, documented in `plugin.ts`).

| Type | Data shape (closed) | Why | Sources that can feed it now |
|---|---|---|---|
| `graph` (network / service topology) | `nodes[{id,kind,label,tone,entity?,meta?}]`, `edges[{from,to,kind,label?,tone?,weight?,direction?}]`, `focus?`, `layout?: 'force'\|'layered'\|'radial'`. Caps: 300 nodes, 1000 edges. | Blast radius, lateral movement, dependency of the failing service, VPC / SG reachability. This is the widget the request named. | `libs/architecture-map` (`depends_on`), EC2/VPC describe (SG, subnet, ENI), WAF ACL → resource associations, Security Hub finding `Resources[]`, Cortex XDR incident hosts. |
| `findings` (security findings list) | `items[{id,severity,title,resource:EntityRef,firstSeen,lastSeen,status,source,url?,tags?}]`, `counts{critical,high,medium,low}` | GuardDuty, Security Hub, Cortex XDR all return this shape and today have to be squeezed into `table`. Severity ordering, dedup and "new since incident opened" become renderer concerns instead of prompt luck. | GuardDuty, Security Hub, Cortex XDR, later Falco/Wazuh/Sentinel. |
| `events` (audit / control-plane trail) | `events[{t,actor{kind,id},action,target:EntityRef,outcome,sourceIp?,userAgent?,raw?}]` | CloudTrail `lookupEvents`, GitHub audit, IAM changes, deploys. Distinct from `timeline` (incident narrative) and `logView` (free text): actor and target are first class, so the body can group by actor and flag first-seen principals. | CloudTrail, GitHub plugin, Kubernetes audit later. |
| `heatmap` | `xs[]` (time buckets), `ys[]` (categories), `cells[[x,y,v]]`, `scale?: 'linear'\|'log'` | Requests by edge × time, errors by pod × time, WAF blocks by rule × time. The dataviz skill's sequential ramp (`--viz-seq-1..5`) already exists for it. | Any metrics source with `groupBy`. |
| `distribution` (histogram / percentiles) | `buckets[{from,to,count}]`, `percentiles?{p50,p90,p99}` | Latency, request size, WAF sampled request sizes. | CloudWatch statistics, Prometheus histograms. |
| `flow` (Sankey-style) | `nodes[]`, `links[{from,to,value}]` | Traffic path: client → CDN → ALB → target; egress by destination for exfil triage. | VPC flow logs (not integrated yet), WAF sampled requests, ALB access logs. |
| `markdown` (agent note) | `text` (CommonMark subset, no raw HTML), `refs[]` | The status and remediation widgets are logView with `## ` hacks (`libs/dual-track/src/widget.ts:10-12`). Give them a real type with a sanitising renderer. | Beacon, edge agents. |
| `gauge` / SLO burn | `value,min,max,target,tone`, `burnRate?` | The error-budget triple is three stats today; one gauge reads faster. The test-suite fixture type is already named `gauge`. | `libs/slo`. |

Not proposed: freeform HTML or iframe widgets (see §7), pie/donut (a `table` with `share` cells already
does this better), a "map" of hosts (the `graph` type covers it).

The `graph` renderer: hand-rolled SVG with a small force layout (d3-force is 20 KB and pure math, no DOM;
if the team wants zero deps, a 150-line Fruchterman-Reingold does it for 300 nodes). Nodes are entity
chips, so Proposal C's hover cross-highlight works inside and across widgets. Clicking a node opens its
resource page; clicking an edge shows the relationship's provenance.

Kinds: add `findings` and `graph` to `SourceKind` alongside the four existing ones, with capability
objects like `MetricsCapability`, so `get_signal_catalog` can advertise them and the raw-shape planner
(`widget-plan.ts`) can pick the type without prompt guessing. Filing security under `changes` is why the
agent reaches for `table`.

## 7. MCP UI (SEP-1865 / MCP Apps): recommendation

The extension went stable 2026-01-26 and was folded into the core extensions framework in the 2026-07-28
spec. A tool declares `_meta.ui.resourceUri: "ui://…"`, the host renders a `text/html;profile=mcp-app`
resource in a sandboxed iframe under a CSP built from `_meta.ui.csp`, and the two talk JSON-RPC over
postMessage (`ui/initialize`, `ui/notifications/tool-result`, `tools/call`, `ui/open-link`, `ui/message`,
`ui/request-display-mode`, `ui/update-model-context`, `ui/notifications/host-context-changed` for theme,
size and locale). Claude web/desktop, VS Code and Goose host it.

Landfall sits on both sides of that protocol, and the two directions deserve different answers.

**As a host (rendering third-party MCP Apps on the canvas): not now, and likely not in the war room.**
The canvas's whole guarantee is "a producer cannot smuggle fields toward the DOM" and "agents never render
freeform HTML into the page" (PRODUCT_PLAN §6, `widget-catalog/src/types.ts:1-6`). Grafana's MCP server
already advertises a `ui://` panel viewer (visible in the captured fixture); hosting it would put a
vendor-scripted iframe with a `connect-src` allowance next to the incident's shared context. If a hosted
app is ever wanted, put it behind the artifact viewer's rules (isolated origin, `resourceDomains` only,
no `connect-src`, no `tools/call` bridge), as a separate "embedded panel" card type that is visibly not a
widget, and treat it as a spec with its own security review. It does not need to block anything in this
document.

**As a server (Landfall's own MCP tools returning an interactive UI): worth doing, and cheap.**
The hosted connector's `get_incident_status`, `get_manager_brief`, `get_investigation_summary` and
`describe_widget_types` are text today. An MCP-App version renders the same closed widget spec with the
same `libs/warroom-ui` bodies, bundled as one self-contained HTML resource (no external domains, so the
default restrictive CSP applies). Inside Claude, Goose or VS Code a person then sees the actual canvas
cards, the brush from Proposal A, and the info view from B, and can click "open in Landfall" via
`ui/open-link`. Because the UI only ever receives Landfall's validated widget JSON, it adds no new trust
surface: the renderer is ours, the data is already what the API returns. Capability negotiation is
graceful (servers check `capabilities.extensions["io.modelcontextprotocol/ui"]` and fall back to text),
so nothing breaks for hosts without it. This is also the natural home for the "portable dashboard"
in PRODUCT_PLAN §4.6 that was never built.

The Go CLI (`landfall serve`) is the same story for local hosts, as a follow-up PR in `landfall-cli`.

## 8. Further improvements found during the review

1. **Server-side shared layout.** Layout and window are per-viewer localStorage, so two responders never
   see the same wall. Add `canvas.layout.saved` (versioned, per incident, last-writer-wins with a "restore
   mine" escape) reusing the dormant `LayoutCell` artifact in `libs/dashboard-engine/src/artifact`.
2. **Per-widget refresh actually refreshes one widget.** Today ↻ re-queries the whole canvas. With
   Proposal A's per-widget windows, a single-widget path is required anyway.
3. **Legend click toggles a series**; long-press isolates it. Inert legend spans today.
4. **Cross-widget hover.** A hovered time on one chart draws the crosshair on every time-axis card
   (shared `hoverT` in canvas state). Cheap and the single most-requested comparison gesture.
5. **Threshold and marker interactions.** Markers (deploys, alerts) are drawn but not clickable. Click a
   marker → jump to that timeline event; click a threshold → open the alert rule's info.
6. **Empty and error states carry a next step.** "No data in this window" should offer "widen to incident
   window" and "ask Beacon why" instead of text alone.
7. **Widget confidence.** Hypotheses carry confidence, widgets do not. Surface the `partial` flag from
   `pluginCalls[]` as a "partial data" badge rather than silently rendering a truncated series.
8. **Deep links.** `#w=<id>&from=&to=` so a chat line or a postmortem can point at a card in a range.
9. **Density modes.** A "compact" wall (stat tiles at 180px, charts at 200px) for the 20-widget incident;
   the flex-wrap wall can do it with one data attribute.
10. **Accessibility.** Charts are `role="img"` with a generic label; give each an `aria-describedby`
    summary (min/max/last, generated from the data) and make the brush keyboard-operable (§3).
11. **Screenshot-verified specs.** `canvas-widgets-v3` has `review.md` but no `verification-*.md`; the
    `tour.e2e.ts` recipe (stubbed API, no docker) is the cheap way to lock every card type in both themes.
    Any spec from this review should list it as a task.

## 9. Suggested sequencing

Phase 1 (one feature spec): Proposal B's clean face + menu + info view, using only fields already on the
wire, plus item 2 (single-widget refresh). No contract changes, no timeline events.
Phase 2: Proposal A (brush, per-widget window override, apply-to-canvas), items 3, 4, 8.
Phase 3: Proposal C (EntityRef unification, resource page), then D's `graph` and `findings` types with the
two new SDK kinds; security triggers for GuardDuty/Security Hub (epic #627) become straightforward once
`findings` exists.
Phase 4: MCP-App rendering of Landfall's own tools in the hosted connector and the CLI.

Each phase is a `/speckit.specify` in its own right; the constitution's integration rule (docs page,
dynamic agent access, triggering, architecture page) applies to Phase 3's security sources.
