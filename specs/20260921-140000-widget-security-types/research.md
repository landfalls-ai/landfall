# Research: security and topology widget types

Every claim below was checked against the live source. Where the review's Proposal D or my own first
draft asserted something that turned out to be wrong, the correction is stated rather than quietly
dropped, because two of them change the design.

## R1. Do NOT add `findings` or `events` to `SourceKind`. (Correction: the review proposed it.)

The review's closing paragraph says to "add `findings` and `graph` to `SourceKind` alongside the four
existing ones … Filing security under `changes` is why the agent reaches for `table`." That diagnosis
is wrong, and acting on it would cost real breakage for no gain.

`SourceKind` is `'metrics' | 'logs' | 'changes' | 'chat'` (`libs/signals/src/model/raw.ts:103`), and
`raw.ts:100` states plainly that `changes` means "deploys, commits, CloudTrail". Every operation on
GuardDuty, Security Hub, WAFv2 and Cortex XDR is already `kind: 'changes'`
(`guardduty.plugin.ts:60,73,85`, `securityhub.plugin.ts:46`, `wafv2.plugin.ts:83,96`). Adding members
would mean **re-labelling existing operations**, which moves the marketplace's `kinds` column for
`aws` and `cortex-xdr` and breaks `libs/signals/test/kinds.spec.ts`'s per-plugin `EXPECTED_KINDS`.

It also buys nothing, because **a widget type does not require a `SourceKind`**. `geo`, `timeline`
and `table` all exist today with no kind of their own. The agent picks a type from the catalog, not
from a kind.

Worth recording for whoever does widen the union one day: there is **one** compile error waiting
(`libs/org-ui/src/features/marketplace/marketplaceGroups.ts:16`, an exhaustive `Record<SourceKind,…>`)
and **four hand-mirrored lists that fail silently or only at test time** —
`SOURCE_KINDS` (`raw.ts:106`), the protocol `z.enum` (`protocol/schema.ts:34`), a second independent
`z.enum` in `libs/contracts/src/dto/marketplace.ts:13`, and `KIND_ORDER`
(`marketplaceGroups.ts:23`, whose omission silently drops a group from the marketplace UI). There is
no `never` exhaustiveness assertion anywhere in that area.

**Decision**: `SourceKind` is untouched by this feature.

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

## R4. `findings` is shippable, but its field mapping is the honest risk.

There is **not one captured real finding payload in this repository**. Every fixture is a
hand-written stub inside a conformance spec:

| source | fixture (verbatim) |
|---|---|
| guardduty | `{ Findings: [{ Id, Type, Severity: 5, AccountId, Region }] }` |
| securityhub | `{ Findings: [{ Id, ProductArn, Severity: { Label: 'HIGH' }, Title }] }` |
| wafv2 | `{ SampledRequests: [{ Action: 'BLOCK', Timestamp, Weight }], PopulationSize, TimeWindow }` |
| cortex-xdr | none at all |

Against the review's proposed `{id, severity, title, resource, firstSeen, lastSeen, status, source,
url?}`, only `id` is reliably present across all three. GuardDuty's severity is a number (0.1 to 8.9)
where Security Hub's is a label. GuardDuty has **no status field at all** (workflow state is
`Service.Archived`, a boolean); Security Hub has **three** competing ones (`Workflow.Status`,
`Compliance.Status`, `RecordState`). `resource` is `Resources[]`, an array, in ASFF, so "the
resource" is already a choice rather than a field. `url` exists in neither and must be constructed.

Two things follow, and both are in the design:

1. **Landfall's `findings` contract is Landfall's own shape, not a vendor's.** Severity is a closed
   five-value vocabulary that the extraction maps onto; it is not passed through. `status` is
   optional, because for GuardDuty the honest answer is that there isn't one.
2. **The extraction arm omits rather than invents.** A field the payload does not carry is absent
   from the widget, and the card renders the absence rather than a placeholder. This is the same
   discipline the existing arms use.

A real capture from a live account is recorded as owed, in the same way `specs/20260906-202137-pluggable-core`
captured `mcp-grafana` and PR #2185 still owes a real relay capture. The contract does not depend on
that capture; the accuracy of the mapping does, and the plan says so rather than implying the
fixtures verify it.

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

## R7. What actually breaks when a widget type is added

Five switches over `WidgetType` exist. **Only three fail loudly**, and the plan must not rely on the
compiler for the other two:

| function | file | missing arm |
|---|---|---|
| `extractForWidget` | `widget-plan.ts:91` | compile error |
| `shapeWidgetData` | `widget-contracts.ts:28` | compile error |
| `WIDGET_RENDERERS` | `warroom-ui/widgets/registry.ts:36` | compile error (exhaustive mapped type) |
| `VALIDATORS` | `widget-catalog/validate.ts:233` | compile error (exhaustive `Record`) |
| **`shapeSeriesSet`** | **`widget-plan.ts:283`** | **silently returns `undefined`**, falls through to `shapeWidgetData` |
| **`suggestWidgetType`** | **`widget-plan.ts:64`** | **silently returns `table`** via its `default:` arm |

Generated and mirrored artefacts, none of which the compiler guards:

- `libs/widget-catalog/src/widget-type-table.cjs` — regenerate with
  `node libs/widget-catalog/scripts/generate-widget-type-table.mjs`. `test/drift.spec.ts` asserts the
  committed file equals a fresh render.
- `apps/docs/src/pages/reference/widget-catalog.json` — regenerate with the one-liner recorded
  verbatim at `libs/widget-catalog/test/docs-snapshot.spec.ts:5`.
- `libs/diagnosis-agent/src/system-prompt.mjs` — `drift.spec.ts:33` asserts the prompt names every
  query-backed type as a quoted string.
- The `CodegenOp` union is **also spelled out as a JSDoc string** inside
  `renderWidgetTypeTableModule` (`plugin.ts`, the `@typedef` line). Widening the union without
  editing that string produces a snapshot that no longer type-documents itself.

Two assertions that sound like they will break and do not:

- `drift.spec.ts:45` asserts `dataOnlyTypes()` equals every type except `codeFinding`. It survives,
  because `codeFinding` is the only type that is neither query-backed nor data-only, and all three
  new types are data-only.
- The CLI enum check (`drift.spec.ts:49`) is one-directional: the Go CLI's enum must be a **subset**
  of the catalog. Adding types here cannot break it. Teaching the CLI to emit them is the usual
  second PR in `landfalls-ai/landfall-cli`, sequenced after this lands.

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
