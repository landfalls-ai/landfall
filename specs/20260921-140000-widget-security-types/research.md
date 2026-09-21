# Research: audit-trail and topology widget types

Every claim below was checked against the live source. Where the review's Proposal D, or my own
first draft, asserted something that turned out to be wrong, the correction is stated rather than
quietly dropped.

**Revision, after the senior design review (constitution v1.3.0).** The review found four
mechanism claims in this document's first draft that were wrong in ways that would have shipped
silent bugs. R1's stated reason was wrong (though its conclusion survives), R7's table of what
breaks was incomplete in both directions, the query-backed decision quietly conscripted a value the
`CodegenOp` union cannot honestly supply, and the `graph` request path did not exist. Each is
corrected below and marked. `findings` is removed from this feature entirely; R4 records why.

## R1. Do NOT widen `SourceKind`, but a new widget type DOES need a kind. (Two corrections.)

The review's closing paragraph says to "add `findings` and `graph` to `SourceKind` alongside the
four existing ones … Filing security under `changes` is why the agent reaches for `table`." The
conclusion to reject that is right. Both reasons the first draft gave for it were wrong.

**The conclusion.** `SourceKind` is `'metrics' | 'logs' | 'changes' | 'chat'`
(`libs/signals/src/model/raw.ts:103`), and `raw.ts:100` states that `changes` means "deploys,
commits, CloudTrail". CloudTrail's `lookupEvents` is already `kind: 'changes'`
(`cloudwatch/cloudwatch.plugin.ts:346-358`), which is correct and wants no new member. Adding one
would re-label existing operations and move the marketplace's kinds column for every AWS
installation.

**Correction 1: there is no compile error waiting, not one.** The first draft cited
`libs/org-ui/src/features/marketplace/marketplaceGroups.ts:16` as an exhaustive
`Record<SourceKind, …>` that would fail to compile. It would not. That file's `SourceKind` is
declared locally at `:8` as `MarketplaceListing['kinds'][number]`, which resolves through
`libs/org-ui/src/api/marketplace.ts:5` to `@landfall/contracts`'s **own** `SourceKindSchema` z.enum
(`libs/contracts/src/dto/marketplace.ts:13`), not to the `libs/signals` union. Widening
`raw.ts:103` produces **no compile error anywhere**; all five mirrors are silent or test-only
(`SOURCE_KINDS` at `raw.ts:106`, the protocol `z.enum` at `protocol/schema.ts:34`, the contracts
z.enum, `KIND_ORDER` at `marketplaceGroups.ts:23`, and `kinds.spec.ts`'s per-plugin expectations).
The decision stands and is strengthened; the evidence for it was wrong and would have misled
whoever widens it later.

**Correction 2, and this one changes the build: a widget type DOES require a kind mapping.** The
first draft claimed "a widget type does not require a `SourceKind`… the agent picks a type from the
catalog, not from a kind." That is false in the one place it decides behaviour.
`libs/diagnosis-agent/src/codegen.mjs:21`:

```js
const KIND_FOR = { chart: 'metrics', stat: 'metrics', table: 'metrics', logView: 'logs', timeline: 'logs' };
```

and `kindForWidgetType` (`:98-100`) returns `KIND_FOR[widgetType] ?? 'metrics'`, typed
`'metrics' | 'logs'`. `defaultOperationFor` (`:111-127`) then picks the widget's default read **by
that kind**: it looks for the source's canonical `range` descriptor of that kind first.

So an `events` widget with no `KIND_FOR` entry resolves to kind `metrics`, finds CloudWatch's
canonical metrics range descriptor, and reads **`getMetricData`** — a metrics read aimed at an audit
widget, silently, with no error. This is ESM that `tsc` never typechecks, so nothing catches it.

`KIND_FOR` gains `events: 'changes'` and `kindForWidgetType`'s return type widens to include
`'changes'`. That is the correct use of the existing vocabulary, and it is what makes the decision
not to widen `SourceKind` actually work rather than merely sound plausible.

## R1a. `events` needs one honest new `CodegenOp`, and this is why `findings` cannot have one.

**New, after the review.** Making a type `queryBacked: true` is not free: `drift.spec.ts:27`
asserts every query-backed type has a non-null `op`, and `op` is typed `CodegenOp`
(`libs/widget-catalog/src/plugin.ts:19`), a closed union of three CloudWatch operation names. The
first draft treated widening it as a cosmetic trap about a JSDoc string. It is a design decision.

For `events` the honest value exists: `'lookupEvents'` is a real operation, on a real plugin, that
returns exactly what the type renders, in one call. `CodegenOp` widens by exactly that one member,
and the JSDoc `@typedef` inside `renderWidgetTypeTableModule` must be widened in the same edit or
the generated snapshot stops describing itself.

For `findings` no honest value exists. GuardDuty requires three calls in sequence,
`listDetectors` → `listFindings` → `getFindings` (`guardduty/guardduty.plugin.ts:57-91`); only
Security Hub's `getFindings` (`securityhub.plugin.ts:44`) is a single call. One default-read slot
per type cannot express that, so a query-backed `findings` would carry a Security-Hub-only default
silently aimed at GuardDuty. This, together with R4, is why `findings` left this feature.

## R2. Do NOT add a `toFindings` shape adapter. (Correction: my own first draft assumed one.)

`libs/signals/src/plugins/shape-registry.ts` maps a source id to `{ toSeries?, toEntries? }` and has
exactly **one** production call site (`apps/core-api/src/dashboards/dashboards.module.ts:58`). Its
header explains why those methods must be static: the render host is built once per process at DI
time with a callback carrying no `TenantContext`.

A third slot is mechanically possible but costs nine touch points, including new static members on
three plugin classes that have none today, a widened `ShapedRaw`, a third rung on the host's shape
ladder (`host.ts:255`), a matching change to the credentialed twin
(`apps/core-api/src/signals/shape-adapters.ts`), and the hard-coded eight-key drift assertion at
`libs/signals/test/shape-registry.spec.ts:36`.

None of that is necessary, because the planner has a **second, structural path** that already handles
exactly this case. `extractForWidget` receives the raw response and reads it by key: the `timeline`
arm reads `raw.Events` directly (`widget-plan.ts:105-112`). A `findings` arm reading `raw.Findings`
is the same mechanism, one file, no registry.

The registry's own comment (`shape-registry.ts:24-28`) says guardduty/securityhub/wafv2 have
"nothing to adapt". That is true **of the two slots that exist** — their data is neither a metric
series nor a log stream. It is not a claim that the data is unshapeable, and quoting it that way
would misread it.

**Decision**: the new types are fed through `extractForWidget`, not through the shape registry.

## R3. `events` is nearly free, and it fixes a live data loss.

`lookupEvents` already exists as a CloudTrail operation on the CloudWatch plugin
(`cloudwatch.plugin.ts:347-358`; CloudTrail is folded into that plugin, it is not its own).
`classifyRaw` already recognises the response as `'trail-events'` (`widget-plan.ts:50`), and even
checks for the `CloudTrailEvent` key. And then the `timeline` arm throws almost all of it away
(`widget-plan.ts:105-112`):

```ts
return { events: trail.map((e, i) => ({
  t: String(isObj(e) ? (e.EventTime ?? e.timestamp ?? i) : i),
  label: isObj(e) ? String(e.EventName ?? e.message ?? '') : String(e) })) };
```

Two strings per event. `Username`, `EventSource`, `AwsRegion`, `Resources[]`, `ReadOnly`, `EventId`
and the whole `CloudTrailEvent` blob (which carries `sourceIPAddress`, `userIdentity`, `errorCode`)
are dropped. So the actor and the target of every control-plane change Landfall reads are fetched
over the wire and discarded before they reach the canvas.

**Consequence for the plan**: routing `'trail-events'` to `events` instead of `timeline` is a
deliberate behaviour change, and `libs/dashboard-engine/test/widget-plan.spec.ts:48-54` asserts the
current routing. That test is updated on purpose, and the plan says so.

**Caveat, recorded**: no real CloudTrail event body exists anywhere in this repository. The
conformance fixture is `{ Events: [] }` (`cloudwatch.conformance.spec.ts:31`) and the planner
fixture has two fields. `LookupEvents` is Pro-gated on community LocalStack
(`libs/simulation/src/model.ts:71-73`), so the simulation harness substitutes a synthetic record.
The extraction arm is therefore written defensively in the house style (`e.EventTime ?? e.timestamp
?? i`), reading what is present and omitting what is not, and a capture against a real account is
recorded as owed.
## R4. `findings` is NOT shippable in this feature. (Revised after the review.)

The first draft concluded "shippable, but its field mapping is the honest risk". The review
disagreed, and on re-examination it is right. Three independent blockers, not one risk:

**1. No captured payload exists.** Every fixture is a hand-written stub in a conformance spec:

| source | fixture (verbatim) |
|---|---|
| guardduty | `{ Findings: [{ Id, Type, Severity: 5, AccountId, Region }] }` |
| securityhub | `{ Findings: [{ Id, ProductArn, Severity: { Label: 'HIGH' }, Title }] }` |
| wafv2 | `{ SampledRequests: [{ Action, Timestamp, Weight }], PopulationSize, TimeWindow }` |
| cortex-xdr | none at all |

Of the nine fields a findings item wants, only `id` is reliably present across all three. GuardDuty
severity is a number where Security Hub's is a label. GuardDuty has **no status field** (workflow
state is `Service.Archived`, a boolean); Security Hub has **three** competing ones. `resource` is
`Resources[]`, an array, so "the resource" is already a choice. `url` exists in neither.

**2. No single operation returns findings from GuardDuty.** See R1a: three calls in sequence, and
the catalog holds one default read per type.

**3. The link out would be a new trust surface.** A findings item wants a `url`. The only precedent,
`codeFinding`'s `permalink`, is **server-built** and its type is excluded from the edge-shareable
set (`libs/edge-consolidation/src/types.ts:65-69`). A data-only `findings` type would accept any
`https://` an edge agent supplies and the card would link it. An `^https:` test is not a trust
check. That deserves its own decision.

**Decision**: `findings` leaves this feature. It returns as its own once one real GuardDuty
response and one real Security Hub response are captured, the way this repository captured a real
Grafana MCP response before building against it. The catalog grows by appending, so nothing here
blocks it. The contested design questions are recorded so they are not re-litigated from scratch:
severity must be a Landfall vocabulary rather than a passthrough; `status` should probably carry
`notified` as well as `active`/`suppressed`/`resolved`, because "has anyone been told" is an
incident-time question that Security Hub's `Workflow.Status` answers and a three-value set discards.
## R5. `graph` has a clean data seam that is not a telemetry source.

`libs/architecture-map` holds the graph already. `ArchitectureElement`
(`libs/architecture-map/src/types.ts:94-112`) carries `elementKey`, `title`, `elementType`
(`service | component | data_store | external_dependency`), `confidence` and `status`.
`ArchitectureRelationship` (`:115-132`) is an adjacency edge in all but name, and `depends_on` is
confirmed as the only relationship type in v1 (`:19-21`).

Best of all, **a whole-graph server read already exists**:
`ArchitectureMapService.getMap(slug)` (`architecture-map.service.ts:141-149`) returns elements,
relationships and conflicts in one tenant-scoped call, already exposed on the controller and already
consumed by the org UI.

Two facts shape the design:

- **It is not a plugin.** No `OperationDescriptor`, no `RawResult`, no `SourceKind`. It cannot ride
  the raw-to-shape pipeline at all. So `graph` is `queryBacked: false, op: null` and is produced by
  its own builder, exactly as `codeFinding` is produced only by the finding path.
- **Nothing in the architecture-map stack has a cap.** `listActiveElements` is an unbounded
  `findMany`; the ingest consumer iterates the extraction unbounded; the spec anticipates "a
  several-hundred-page architecture PDF" as input (`specs/20260825-architecture-map/spec.md:312`).
  Every other widget type has a cap. This one gets both a contract cap and a render cap, and the
  builder never asks for more than it will draw.

Worth noting for the spec's value claim: the architecture map's current UI renders its elements and
relationships as two flat lists of `<section>` rows with no `<svg>` anywhere
(`ArchitectureMapPage.tsx:609,630`). An organisation that has uploaded architecture documents has
never seen its dependency graph drawn. This widget would be the first time.

## R5a. The `graph` request path does not exist, and building it is part of this feature.

**New, after the review.** The first draft said `graph` is "produced by its own builder, exactly as
`codeFinding` is produced only by the finding path", and stopped. Two things are wrong with that.

**`codeFinding` is not a precedent for an agent-requestable widget.** It is emitted as a side effect
of a finding that carries a code reference: `apps/core-api/src/diagnosis/code-finding-widget-events.ts:35-36`
synthesises the `requested`/`executed` event pair directly, and the type is deliberately excluded
from the edge-shareable set. No agent ever asks for one.

**And `add_widget('graph')` is rejected before any builder could run.**
`apps/core-api/src/dashboards/widget-request.ts:100` refuses a request that does not name a source,
an operation and a resource; `:110` then refuses any type that is not query-backed. `graph` fails
the first check. `WidgetBuildService.buildAndRender` calls `mapWidgetRequest` first, so there is no
path by which a topology card reaches a canvas.

**So this feature adds one: a platform-built widget request.** A widget type declares
`built: 'platform'`. For such a type, `mapWidgetRequest` takes a second branch: it requires
`request.subject.entityKey` instead of a query, validates it with `parseEntityKey` from
`@landfall/contracts` (the phase-3 vocabulary, so a bad key is refused with a reason rather than
reaching a builder), skips every query and scope check, which do not apply, and returns a mapping
carrying the subject and no query. `WidgetBuildService` then dispatches to the topology builder
rather than the executor, and appends the same `requested`/`validated` event pair every other
widget produces, so the timeline, the Info view and the resource page all keep working unchanged.

That is one optional field on the existing `add_widget` tool, not a new tool. It is an agent-facing
change and the spec states it as one, because the alternative is a widget type nothing can request.

## R6. No graph library, and the standing precedent is against adding one.

Verified across every `package.json` in the workspace: no d3, dagre, elkjs, cytoscape, sigma,
mermaid, recharts or any charting package. `grep` for force layout, topology or adjacency in `.ts`
and `.tsx` returns two hits, both prose in unrelated strings.

Every visual widget on the canvas is hand-written SVG: `TimeSeriesChart.tsx`, `WorldMap.tsx`,
`Sparkline.tsx`, and nothing else. `libs/warroom-ui/package.json`'s `landfall.why` records that its
dependency list must stay a subset of `apps/web`'s.

Under the constitution's buy-over-build principle, adding a dependency needs an argument. The
argument fails here: the layout this widget needs is a ranked placement around a focus node for at
most sixty nodes, which is under two hundred lines of pure arithmetic, whereas a general graph
library brings a DOM-measuring, animation-driven runtime that the string-rendered test environment
(node, `react-dom/server`, no jsdom) cannot execute at all.

**Decision**: hand-written, deterministic, synchronous layout. The three existing hand-rolled SVG
widgets are the precedent, not an exception to it.
## R7. What actually breaks when a widget type is added (Revised: the first draft's table was wrong in both directions.)

The first draft said "five switches, only three fail loudly". It missed a silent switch, missed a
silent ESM map, and missed two loud guards. Corrected and verified:

**Fails loudly (the compiler catches it):**

| guard | file |
|---|---|
| `extractForWidget` | `widget-plan.ts:91` |
| `shapeWidgetData` | `widget-contracts.ts:28` |
| `VALIDATORS` | `widget-catalog/validate.ts:233` |
| `WIDGET_RENDERERS` | `warroom-ui/widgets/registry.ts:36` |
| `BUILTIN_WIDGET_TYPES` | `widget-catalog/src/types/index.ts:20-27`, and its registration loop must run in `WIDGET_TYPES` order or `widgetTypeSelfCheck` fails |

**Fails silently (nothing catches it, so each needs its own task and test):**

| guard | file | what a missing arm does |
|---|---|---|
| `shapeSeriesSet` | `widget-plan.ts:283` | returns `undefined`, falls through to `shapeWidgetData` |
| `suggestWidgetType` | `widget-plan.ts:64` | its `default:` arm silently returns `table` |
| **`flattenWidgetData`** | **`warroom-ui/widgets/flatten.ts:41-129`** | **its `default:` returns one opaque `{"json": …}` row, so the Info view's data table and the CSV export show a blob instead of columns.** Its own header says the catalog is closed so the switch is exhaustive, which this feature makes false. |
| **`KIND_FOR`** | **`diagnosis-agent/src/codegen.mjs:21`** | **the widget's default read is chosen by the wrong kind (see R1). ESM, never typechecked.** |
| `isEmptyMetricResult`'s allow-list | `dashboards.engine.ts:102` | names `logView`/`timeline`/`codeFinding`; a new type is saved only by the adjacent shape check. Add the names defensively. |
| the prose type list inside `add_widget` | `diagnosis-agent/src/tools.mjs:309` | goes stale silently; `drift.spec.ts` only checks `system-prompt.mjs`. |

**Generated and mirrored artefacts, none compiler-guarded:**

- `libs/widget-catalog/src/widget-type-table.cjs` — `node libs/widget-catalog/scripts/generate-widget-type-table.mjs`.
- `apps/docs/src/pages/reference/widget-catalog.json` — the one-liner at `docs-snapshot.spec.ts:5`.
- `libs/diagnosis-agent/src/system-prompt.mjs` — `drift.spec.ts:33` asserts every query-backed type
  is named as a quoted string.
- The `CodegenOp` union, spelled out again as a JSDoc `@typedef` inside `renderWidgetTypeTableModule`.

**Two assertions that sound like they break and do not**, verified:

- `drift.spec.ts:45` asserts `dataOnlyTypes()` equals every type except `codeFinding`. It survives:
  `codeFinding` is the only type that is neither query-backed nor data-only, and both new types are
  data-only.
- The CLI enum check (`drift.spec.ts:49`) is one-directional. Adding types here cannot break it;
  teaching the Go CLI to emit them is the usual second PR in `landfalls-ai/landfall-cli`.

## R7a. The entity hover contract does not reach a widget body.

**New, after the review.** The spec asks a graph node and an event target to behave like the Info
view's entity chip. Nothing supports that today:

- `WidgetBodyProps` (`warroom-ui/widgets/registry.ts:11-22`) is `{data, sliding, onBrush,
  onZoomOut, sharedHoverMs, onHoverChange}`. `onHoverChange` is the **time** hover from phase 2, not
  an entity hover. `WidgetCard.tsx:100` passes exactly those six.
- `EntityChip` needs a `slug` to link to the resource page (`EntityChip.tsx:48`), and no body
  receives one.
- The dim rule is `dimmed={highlightEntity !== null && (!w.entity || entityKeyOf(w.entity) !== highlightEntity)}`
  (`CanvasPanel.tsx:443`). It keys on the card's single entity, so a card holding many entities
  dims as a whole when any other card's chip is hovered, which is the opposite of what a topology
  card should do.

So this feature threads `onEntityHover` and `slug` through `WidgetBodyProps` and `WidgetCard`, and
changes the dim rule from "this card's entity equals the highlighted one" to "this card contains
the highlighted one", with a card declaring the set of entities it holds. That is a small change to
phase 3's mechanism and it is the right one: phase 3 only ever had single-entity cards.
## R8. The vendor-token guard has exactly one slot left

`libs/signals/test/no-vendor-parsing.spec.ts` scans `libs/dashboard-engine/src`,
`apps/core-api/src/incidents/watcher`, `apps/core-api/src/live-metrics` and `libs/diagnosis-agent/src`
for vendor tokens, and permits at most **four** lines marked `// vendor-fallback:`. Three are used.
Its comment says a fifth "is a design smell and fails here on purpose".

The `events` arm needs no new token: `Events` and `EventName` are already read there, and
`'trail-events'` already classifies. The `findings` arm reads `Findings`, which is not in the guard's
token regex (`/Datapoints|MetricDataResults|pointlist|resultType/`), so it does not consume the last
slot either. This was checked rather than assumed, because spending the last marker would be a
decision worth making deliberately.
