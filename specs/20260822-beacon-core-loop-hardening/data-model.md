# Data Model: Beacon Core Investigation Loop Hardening

No new Prisma entities, migrations, or event types. Every addition below is either
in-process/per-run state (gone the moment the run ends) or a small additive field on an
existing in-memory type.

## Per-run state (closure-scoped, `libs/diagnosis-agent/src/tools.mjs`)

- **`orgMemoryConsulted: boolean`** (Story 3) — `false` at the start of `buildTools(ctx,
  ports)`, set `true` the moment `query_org_memory`'s callback runs (regardless of result).
  Read by `raise_hypothesis`'s callback. Lifetime: exactly one `agent.invoke()` call — the
  same lifetime `buildTools` itself already has (`runner.mjs` calls it fresh per run).
- **`widgetAttempts: Map<resource, { count: number; lastError?: string }>`** (Story 2) —
  keyed by the scope resource a widget visualizes (not `widgetId`, since a retry after
  failure is a NEW `widgetId` per `buildWidgetSpec`'s existing id-generation, but the same
  underlying resource/intent). Incremented by `buildAndRenderWidget`'s real outcome
  (threaded back through the `widget:` port), read by the new `check_widget_status` tool
  and by `add_widget`'s own callback to refuse a 4th attempt at the same resource (FR-005's
  bound — 3 attempts, matching this codebase's existing small-integer-cap convention).
  Same per-run lifetime as `orgMemoryConsulted`.

## Existing event types, reused unchanged

- `agent.widget.requested` / `.codegen` / `.validated` / `.signed` / `.executed` /
  `.rendered` / `.failed` (Story 2 retries are additional cycles through these SAME event
  types — `buildAndRenderWidget`'s existing shape, `diagnosis.service.ts` L586-638 — not a
  new type).
- `agent.hypothesis.raised` (Story 3 — unchanged event shape; only the calling discipline
  that gates reaching it changes).

## New tool contract (`libs/diagnosis-agent/src/tools.mjs`)

- **`check_widget_status`** (Story 2, new read-only tool):
  - Input: `{ resource: string }` (a scope resource, same validation as `add_widget`'s
    existing `isScopedResource` check).
  - Output: `{ status: 'ok' | 'failed' | 'pending' | 'never-attempted', attempts: number,
    lastError?: string }`.
  - No new event — purely reads the per-run `widgetAttempts` map above.

## Existing tool contracts, behavior change only (no schema change)

- **`raise_hypothesis`** (Story 3): unchanged `inputSchema`. Callback gains a precondition
  check; returns a `REJECTED: call query_org_memory before raising your hypothesis.`
  string (same shape as `add_widget`/`post_finding`'s existing `REJECTED:` convention) when
  `orgMemoryConsulted` is `false`, instead of calling `ports.hypothesis(i)`.
- **`add_widget`** (Story 2): unchanged `inputSchema`. Callback consults `widgetAttempts`
  before delegating to `ports.widget(spec)`; returns a `REJECTED: already attempted this
  resource N times; check_widget_status for the last error.` string once the bound is hit,
  instead of the unconditional "created" string it returns today.

## Frontend, additive only (`apps/web/src/features/warroom`)

- **`RenderContext.incidentOpen?: boolean`** (Story 4) — new optional field, same additive
  pattern as the existing `answers`/`appliedExternally` fields (`messageRenderers.tsx`
  L243-258). Sourced from data the page already loads for its status badge — no new API
  call.
- **`libs/contracts`** gains the moved `isDirectedAddress` (and its `isIncidentOpen`
  companion, since Story 4's Acceptance Scenario 1 mirrors both checks) — pure functions,
  no new types beyond what `reaction-policy.ts` already declares (`ReactableEvent`, kept
  where it is; only the two predicate functions move).
