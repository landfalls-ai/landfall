# Implementation Plan: Integration Health Freshness in the UI

**Branch**: `104-integration-health-freshness-ui` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/104-integration-health-freshness-ui/spec.md`

## Summary

The API already computes per-provider health freshness (`healthFreshness()` in
`libs/integrations/src/health-freshness.ts`: `never | fresh | stale`) and returns it, along
with `lastHealthStatus` and `lastHealthCheckAt`, from `listProviders`
(`apps/core-api/src/integrations/integrations.service.ts:175-178`). Nothing in `apps/web`
reads it — `IntegrationsPanel.tsx:48-50` renders a bare `✓ healthy` / `✗ failing` from
`lastHealthStatus` alone, with no age and no distinction between "healthy and fresh" and
"healthy but stale." This is a **frontend-only** change: introduce a small pure mapping from
`{healthFreshness, lastHealthStatus, lastHealthCheckAt}` to one of four badge states
(`fresh` / `stale` / `failing` / `never`), each with a distinct `Tone` from the existing
design system, and render it wherever a provider's health is shown today. No API, schema, or
migration change.

## Technical Context

**Language/Version**: TypeScript (React 18, Vite) — matches the rest of `apps/web`
**Primary Dependencies**: None new. Reuses the existing `apps/web/src/ds` design-system
primitives (`Badge`, `Tone`) and the existing `Provider` type from `apps/web/src/api/integrations.ts`.
**Storage**: N/A — no persistence change; consumes fields the API already returns.
**Testing**: Jest (`renderToStaticMarkup`, no jsdom — this app's existing convention per
`OrgMemoryPanel.test.tsx`) for the pure state-mapping function; the same harness for any
presentational assertions.
**Target Platform**: Browser (the org dashboard's Integrations tab, `apps/web`)
**Project Type**: Web application (existing NestJS backend + React frontend monorepo) — this
feature touches only the frontend half.
**Performance Goals**: N/A — pure client-side rendering of already-fetched data, no new
requests, no measurable latency impact.
**Constraints**: Zero new API surface (FR-007); zero new npm dependency; must not alter the
existing "Not configured" rendering (FR-009); must not re-derive the freshness threshold
client-side (FR-006).
**Scale/Scope**: One new pure helper + a handful of render-site edits in two existing
components (`IntegrationsPanel.tsx`, and `ProviderDetail.tsx` if it also renders health).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — N/A / PASS. No infrastructure introduced; this reuses the
  already-shipped pure classifier (`healthFreshness()`) and the existing design-system tone
  vocabulary. No build-vs-buy decision arises.
- **II. Security & Multi-Tenant Isolation** — PASS. No new data crosses a tenant boundary; the
  feature renders data the authenticated, org-scoped `listProviders` call already returns to
  the same viewer. No new authz surface.
- **III. Built for Scale & Statelessness** — PASS. Pure, stateless client-side rendering of
  already-fetched data; no new request, no new backend state.
- **IV. Event-Sourced Truth & Auditability** — N/A. No state-changing action, no new event, no
  audit-relevant action; this is a read-only display change.
- **V. Human-in-the-Loop** — N/A. No state-changing action introduced.
- **VI. Monorepo & Framework Discipline** — PASS. Stays inside `apps/web`'s existing structure
  and design-system conventions; no new service, no new dependency.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows spec → plan → tasks;
  the new pure mapping function is directly unit-testable (four states × boundary conditions),
  consistent with the existing `statusTone`-style pure-helper-plus-test pattern already used in
  this codebase (`OrgMemoryPanel.tsx`'s `statusTone`).
- **Integration documentation requirement (v1.1.0)** — N/A. This feature does not add or
  materially change an externally-facing integration (provider, telemetry source, auth
  provider); it only improves how an *existing* connection's health is displayed. No docs-site
  FR is required.

**Result**: PASS. No violations, no Complexity Tracking entries needed.

## Project Structure

### Documentation (this feature)

```text
specs/104-integration-health-freshness-ui/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output — intentionally empty, see note below
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

No `contracts/` entries: this feature adds no API contract (FR-007) — it is a pure consumer of
the existing `Provider` type already declared in `apps/web/src/api/integrations.ts`.

### Source Code (repository root)

```text
apps/web/src/
├── api/
│   └── integrations.ts              # Provider type — already carries healthFreshness/
│                                     # lastHealthStatus/lastHealthCheckAt (UNCHANGED)
├── features/integrations/
│   ├── health-badge.ts              # NEW: pure state-mapping (Provider → badge state)
│   ├── health-badge.test.ts         # NEW: unit tests for the four states + boundaries
│   └── IntegrationsPanel.tsx        # MODIFIED: catalog-card health render (:48-50 today)
└── ds/
    └── Badge.tsx                    # UNCHANGED — existing Tone-based badge, reused as-is
```

**Structure Decision**: Single new pure module (`health-badge.ts`) colocated with the feature
it serves, following the existing `statusTone`-in-component precedent from `OrgMemoryPanel.tsx`
but pulled into its own file for direct unit-testability. `ProviderDetail.tsx` was checked
during research and does **not** render the persisted `lastHealthStatus`/`healthFreshness`
this story is about — its `health` state is a different, ephemeral concept (the live result of
clicking "Test connection" before saving, ProviderDetail.tsx:34/152-157), which has no
"freshness" question (it was just run) and is out of scope here. `IntegrationsPanel.tsx`'s
`CatalogCard` is confirmed (by exhaustive grep) to be the *only* render site for the persisted
fields — so FR-008's "wherever health is shown" resolves to exactly one component. No backend
directory touched.

## Complexity Tracking

*No entries — Constitution Check raised no violations.*
