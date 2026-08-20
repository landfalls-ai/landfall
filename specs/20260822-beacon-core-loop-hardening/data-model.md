# Data Model: Beacon Core Investigation Loop Hardening

**Revised 2026-08-20**, twice: first for senior design review corrections (S10: `widgetId`
is a deterministic function of the resource, not regenerated per retry), then again after
implementation-time tracing found the widget-resolver widening this document originally
described doesn't work (research.md R2a's three-dead-ends trace) — that half of Story 2 is
deferred alongside Story 1; only the fire-and-forget/retry fix ships this pass. No new
Prisma entities, migrations, or event types. Every addition below is either in-process/
per-run state (gone the moment the run ends) or a small additive field on an existing
in-memory type.

## Per-run state (closure-scoped, `libs/diagnosis-agent/src/tools.mjs`)

- **`orgMemoryConsulted: boolean`** (Story 3) — `false` at the start of `buildTools(ctx,
  ports)`, set `true` the moment org memory has been consulted in this run — either because
  `query_org_memory`'s own callback ran (the common, preferred case: the model chose to
  call it), or because `raise_hypothesis`'s callback self-satisfied the guard on its first
  call (the fallback: the guard performs the consultation itself using the hypothesis
  statement as the topic, then proceeds — research.md R3's corrected design, replacing the
  original reject-and-hope-for-retry approach). Read by `raise_hypothesis`'s callback.
  Lifetime: exactly one `agent.invoke()` call, matching `buildTools`'s own per-run lifetime.
- **`widgetAttempts: Map<resource, { count: number; lastError?: string; stage?: 'scope' |
  'build' | 'execute'; lastParams?: { widgetType: string; transform: string } }>`**
  (Story 2) — keyed by the scope resource a widget visualizes. `widgetId` is a
  **deterministic function of the resource** (`'w-' + resource.replace(/[^a-z0-9]+/gi,
  '-')`, `libs/diagnosis-agent/src/codegen.mjs`) — a retry against the same resource
  produces the SAME `widgetId`, not a new one (corrected from this document's original
  claim). `lastParams` records what varied on the most recent attempt, so a subsequent
  retry can be checked for genuinely varying `widgetType`/`transform` rather than repeating
  the identical call (FR-004's "different approach" requirement). A `stage: 'scope'`
  failure (the resource has no possible rendering path at all — `live-resource-catalog.ts`'s
  unwidened 12-key map, since Story 2's own resolver-widening attempt was found insufficient
  and reverted, research.md R2a's final decision) is treated as terminal on first
  occurrence — no further retry attempts are counted against it, since no `widgetType`/
  `transform` variation can change a resource that fundamentally cannot resolve, and this
  is now the EXPECTED outcome for most non-demo resources, not a rare edge case. Incremented
  by `buildAndRenderWidget`'s real outcome, threaded back through the `widget:` port (which
  must be changed to actually return/expose its chained promise's result — `enqueueTask`
  currently returns `undefined`, research.md R2's S4 correction). Same per-run lifetime as
  `orgMemoryConsulted`.

## Existing event types, reused unchanged

- `agent.widget.requested` / `.codegen` / `.validated` / `.signed` / `.executed` /
  `.rendered` / `.failed` (Story 2 retries are additional cycles through these SAME event
  types — not a new type).
- `agent.hypothesis.raised` (Story 3 — unchanged event shape; only the calling discipline
  that gates reaching it changes).

## New narration (Story 3, closing the M7 observability gap)

- **Org-memory consultation narration**: `query_org_memory`'s callback (whichever path
  triggers it — direct model call, or the `raise_hypothesis` self-satisfying fallback)
  gains a `ports.narrate({ kind: 'org-memory-query', topic, matched: boolean })` call (or
  folds into the existing `query`/`query-failed` narration shape used by `query_metric` —
  implementation's choice, either satisfies "observable on the timeline"). Without this,
  neither the incident's own record nor the local harness's timeline-based checks can
  distinguish "consulted, found nothing" from "never consulted" — a real gap the original
  draft did not address (research.md R3).

## New tool contract (`libs/diagnosis-agent/src/tools.mjs`)

- **`check_widget_status`** (Story 2, new read-only tool):
  - Input: `{ resource: string }` (a scope resource, same validation as `add_widget`'s
    existing `isScopedResource` check) — corrected to match research.md R2a's citation
    exactly (the original draft's research.md text said `check_widget_status(widgetId)`;
    since `widgetId` is a deterministic function of `resource`, keying the tool's own
    input on `resource` is both sufficient and simpler — no separate id lookup needed).
  - Output: `{ status: 'ok' | 'failed' | 'pending' | 'never-attempted', attempts: number,
    lastError?: string, stage?: 'scope' | 'build' | 'execute' }`.
  - Description explicitly states: a `pending` result is the common case immediately after
    `add_widget` (the build pipeline is genuinely slow — 7 sequential timeline appends plus
    codegen/self-debug plus sandbox execute, research.md R2a) and means "do something else
    now, do not immediately re-check" — avoiding reintroducing the wasted-round-trip
    pathology this whole feature exists to reduce.
  - Description MUST NOT contain "create"/"created" or other `FORBIDDEN`-pattern wording
    (`libs/diagnosis-agent/test/tools.test.mjs`'s existing write-verb test, research.md S8)
    — it is read-only and must read that way in its own description too.
  - No new event — purely reads the per-run `widgetAttempts` map above.

## Existing tool contracts, behavior change only (no schema change)

- **`raise_hypothesis`** (Story 3): unchanged `inputSchema`. Callback, on its first call
  in a run where `orgMemoryConsulted` is `false`, performs the org-memory consultation
  itself (using `i.statement` as the topic) before proceeding — no rejection, no dependency
  on the model retrying anything (research.md R3's corrected design). If
  `orgMemoryConsulted` is already `true` (the model called `query_org_memory` itself
  earlier), behavior is byte-identical to today.
- **`add_widget`** (Story 2): unchanged `inputSchema` (schema-widening was attempted, found
  dead code — research.md R2a's final decision — and reverted). Callback consults
  `widgetAttempts` before delegating to `ports.widget(spec)`; if a prior attempt at the
  same resource failed at `stage: 'scope'`, returns `REJECTED: this resource has no
  possible widget rendering — do not retry it.` immediately (no attempt is spent).
  Otherwise, once the bound (3 attempts, a config value mirroring the existing
  `chatReaction.maxPerMin`-style configured-not-hardcoded convention, research.md N8
  correction) is hit, returns `REJECTED: already attempted this resource N times;
  check_widget_status for the last error.` instead of the unconditional "created" string
  it returns today, regardless of the real build outcome — this is the real, in-scope fix
  (FR-004/005), independent of which resources can ever become charts.

## Deferred (Story 1, and Story 2's chart-for-hypothesis-metric half — not implemented
this pass, recorded for a shared follow-up)

- **Resource catalog relevance signal**: whatever purely-structural, non-text signal ends
  up deciding when the canonical demo-bootstrap resource keys apply (research.md R1's
  corrected decision) — no entity defined here, since the mechanism itself needs its own
  design pass (including verifying the trigger-ingest webhook pipeline's authentication of
  `entity` fields, research.md R2a's final decision) before an entity shape can be
  committed to.
- **Widget-resolvable resource**: whatever mechanism eventually lets a widget render a
  resource outside `live-resource-catalog.ts`'s current 12-key map — confirmed entangled
  with the resource catalog relevance signal above (research.md R2a's three-dead-ends
  trace), not a separate follow-up.

## Frontend, additive only (`apps/web/src/features/warroom`)

- **`RenderContext.incidentOpen?: boolean`** (Story 4) — new optional field, same additive
  pattern as the existing `answers`/`appliedExternally` fields. Sourced from data the page
  already loads for its own status badge (`WarRoomPage.tsx`'s existing `archived` check and
  equivalent) — "open" means not resolved/closed/archived, consolidating the three
  independent status-terminality checks the review found across the codebase
  (`reaction-policy.ts`'s `isIncidentOpen`, `incident-events.ts`'s
  `TERMINAL_INCIDENT_STATUSES`, `WarRoomPage.tsx`'s own `archived` check) rather than
  adding a fourth (research.md R4 correction).
- **`apps/web/src/features/warroom/isDirectedAddress.ts`** (new file, Story 4) — the
  duplicated predicate (NOT a `libs/contracts` import — research.md R4's corrected
  decision), with a comment pointing at `reaction-policy.ts` as source of truth and a
  matching set of unit-test cases in `messageRenderers.test.tsx` to catch drift.
