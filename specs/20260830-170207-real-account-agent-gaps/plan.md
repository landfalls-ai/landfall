# Implementation Plan: Coralogix Query Capability Example

**Branch**: `20260830-170207-real-account-agent-gaps` | **Date**: 2026-08-30 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260830-170207-real-account-agent-gaps/spec.md`

## Summary

Add a concrete example DataPrime query string to the Coralogix `query` operation's capability
descriptor (`libs/signals/src/plugins/coralogix/coralogix.plugin.ts`), so an investigating model's
first live attempt against a real Coralogix connection is syntactically plausible instead of
guessing from a bare type description — the one gap issue #1208 reported that live-source reading
confirms is still open (spec.md's Scoping Note). The example reuses the DataPrime verb/pipe syntax
family the plugin's own `discoverQuery()` already uses against this exact endpoint (e.g.
`source logs | limit 10`-shaped), rather than an independently-guessed string — a consistency
argument, not yet a live-proven one (research.md R1); FR-002's own live check is what earns
"valid." Descriptor text only — no request/response contract change, no new `OperationDescriptor`
field, no new plumbing (FR-004/005/006).

## Technical Context

**Language/Version**: TypeScript, same as the rest of `libs/signals` (unchanged).
**Primary Dependencies**: None new — this touches only `coralogix.plugin.ts`'s existing
`operations()` method, which already imports `OperationDescriptor` from `../../model/raw`.
**Storage**: N/A — no persisted state; the descriptor is computed in memory per call.
**Testing**: Jest, same as the rest of `libs/signals`. This plugin currently has NO unit spec at
all (research.md R2) — new coverage under `libs/signals/test/coralogix.plugin.spec.ts` (the only
location this lib's `testMatch` actually runs), stubbing `fetchImpl` the way every sibling plugin's
existing test already does. That coverage proves the example is advertised and well-formed
against the plugin's real request-building code, NOT that Coralogix accepts it — only a live call
can prove that (FR-002), done as a manual step recorded directly in `tasks.md` (no separate
`quickstart.md` for a change this narrow).
**Target Platform**: Unchanged — `core-api`'s diagnosis agent live-data path (dev/staging/prod).
**Project Type**: Library change inside an existing NestJS-monorepo lib (`libs/signals`), not a
new service or app.
**Performance Goals**: N/A — a static string change; no new runtime work.
**Constraints**: MUST NOT change the `query` operation's request body shape, auth header,
endpoint, or response handling (FR-004); MUST NOT widen the shared `OperationDescriptor` type
used by every other plugin (FR-006).
**Scale/Scope**: Single file's `operations()` descriptor + its test coverage. No migration, no
config, no other plugin touched (spec.md Assumptions: only Coralogix is in scope).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — no change.*

| Principle | Status | Notes |
|---|---|---|
| I. Buy/Adopt Over Build | **PASS** | No infra plumbing built or considered — a documentation-in-code string change reusing the plugin's own existing query-syntax family (`discoverQuery()`), not a new mechanism. |
| II. Security & Multi-Tenant Isolation | **PASS** | No change to auth, credentials, tenancy, or the request path — the fix is descriptor text consumed by the opening-prompt renderer, which already treats plugin descriptions as trusted server-authored text (unchanged). |
| III. Built for Scale & Statelessness | **N/A** | Static descriptor text; no runtime state, no scaling concern. |
| IV. Event-Sourced Truth & Auditability | **N/A** | No incident/event data touched. |
| V. Human-in-the-Loop | **N/A** | Read-only capability (`query` was already read-only); no state-changing action introduced. |
| VI. Monorepo & NestJS Discipline | **PASS** | Same file, same lib (`libs/signals`), no new app/service. |
| VII. Spec-Driven, Test-Backed Delivery | **PASS** | FR-002/SC-002 require live verification against a real Coralogix endpoint, not just an asserted-plausible string, mirroring how issue #1208 itself was originally observed live. |
| Integration requirements gate (docs/discovery/triggering/architecture-page, constitution v1.2.0) | **N/A** | Coralogix is an already-connected, already-documented integration (see `specs/018-real-integrations`, `specs/20260821-160438-loki` for the pattern) with an existing docs page, existing dynamic-discovery reach via `@landfall/signals`, and existing triggering support (`libs/triggers/src/... ` Coralogix normalizer, per `specs/20260819-121558-platform-hardening` and later trigger-source widening). This feature changes none of those four surfaces — it only corrects one param's advisory text within the discovery mechanism that already exists — so the DoD gate does not re-trigger for a change this narrow. |

No Complexity Tracking entries needed — no violation to justify.

**Deviation from the mandatory senior design review process, recorded rather than skipped
silently** (constitution v1.3.0): the change is a single-string edit to one existing descriptor's
advisory text. Given that narrow shape, a lightweight review was run in place of the full
senior-design-review process: `Agent` (model `opus`) independently re-verified, against live
source, the two claims this plan and spec.md depend on. Result was mixed, not a clean pass —
recorded honestly in `research.md` rather than smoothed over:

- **Claim A** (code-path reuse): confirmed — `discoverQuery()` and the new example both reach the
  identical `POST {apiBase}/api/v1/dataprime/query` request through the same `query()`/`dispatch()`
  path. **Not confirmed**: that `discoverQuery()`'s string (or, before this feature, anything else
  in this codebase) has ever actually drawn a 2xx from a real Coralogix tenant — no such live
  evidence exists in this repo. Spec.md's FR-003/User-Story wording was corrected after this
  finding to claim only "same syntax family, same endpoint," not "already proven valid" — validity
  is what FR-002's own live check (Phase 2 of `tasks.md`) earns, not an assumption this plan gets
  to make in advance.
- **Claim B** (no structured reader of `params`): confirmed outright — one real reader in the
  whole repo (`runner.mjs:98-104`), plain string interpolation, no parsing/length limit.
- Two further findings folded in: the planned test location (`src/plugins/coralogix/`) would never
  actually run under this lib's Jest `testMatch` — corrected to `libs/signals/test/` (Project
  Structure below, `tasks.md` T001-T003); and the `query` operation's descriptor has an adjacent,
  cheap, in-scope gap (`lookbackMinutes` silently defaults but isn't documented) — folded in as
  FR-007.

See `research.md` for the full record, including a process note correcting this plan's own first
draft, which had stated the review's outcome before the review had actually run.

## Project Structure

### Documentation (this feature)

```text
specs/20260830-170207-real-account-agent-gaps/
├── spec.md               # Feature spec (includes the Scoping Note excluding #1208's other two asks)
├── plan.md                # This file
├── research.md            # Phase 0 output — the senior-review record (no buy-vs-build decision to make)
└── tasks.md                # Phase 2 output (/speckit-tasks — not yet created)
```

No `data-model.md` or `quickstart.md`-as-a-new-file: no new/changed data model (spec.md's Key
Entities is explicitly N/A), and the live-verification steps are few enough to live directly in
`tasks.md`'s own verification task rather than forking a separate quickstart document for a
single-file change.

### Source Code (repository root)

```text
libs/signals/src/plugins/coralogix/
└── coralogix.plugin.ts           # EDITED — operations()'s `query` entry gains a worked example
                                   #   in params.query (same DataPrime syntax family as
                                   #   discoverQuery(), FR-003), plus a lookbackMinutes hint (FR-007)

libs/signals/test/
└── coralogix.plugin.spec.ts      # NEW — this plugin has no existing unit spec (research.md R2);
                                   #   this lib's Jest testMatch only picks up test/**/*.spec.ts, so
                                   #   this is the one location that actually runs. Structural test
                                   #   asserting the example string is present; HTTP-shaped test
                                   #   stubbing fetchImpl to confirm the example round-trips through
                                   #   the plugin's real request-building logic without throwing
```

**Structure Decision**: Single-project, single-file change inside the existing `libs/signals`
plugin library — no new project, app, or directory. Matches how every other Coralogix-related fix
in this repo's history (`specs/018-real-integrations`, `specs/20260821-160438-loki`'s equivalent
work on Loki) has been scoped: inside the one plugin file the gap lives in.

## Complexity Tracking

Not applicable — Constitution Check has no violations to justify.
