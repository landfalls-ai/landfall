# Implementation Plan: Guard fetch-based provider reads at request time

**Branch**: `107-url-read-time-validate` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/107-url-read-time-validate/spec.md` (GitHub issue #333, epic #331)

## Summary

Story #332 (`specs/106-url-ssrf-boundary/`) makes a `url`-typed provider config field a checked
value at `configure`/`health-check` time. That check is honest only if the same address policy also
governs the moment the value is actually dialled, later, by a different code path — otherwise a
value that passed validation in March and rebinds in August sails through unchecked. This plan
closes that gap for the two `fetch`-shaped read paths named in scope: the Datadog source plugin's
real telemetry reads (`queryMetrics`/`listLogs`, made by `@datadog/datadog-api-client`), and the
default `fetchImpl` every `IntegrationAdapter.verify()` call receives when its caller does not inject
one (today exercised by `MockIntegrationAdapter`). Both are wired to the same guarded fetch feature
043 built and story #332 already adopts (`safeFetch`/`resolveAndValidate`, landing at
`@landfall/net-policy`), so exactly one implementation of the address policy exists regardless of
which of these two stories merges first. The Datadog SDK's `Configuration` accepts an injectable
`HttpLibrary` (`ConfigurationOptions.httpApi`); a new `SafeFetchHttpLibrary` adapts that interface to
`safeFetch`, mirroring the `guardedFetch`-adapts-`openid-client`'s-`customFetch` pattern already
proven at `apps/core-api/src/tenant-idp/oidc-client.factory.ts:159-186`. AWS/CloudWatch is untouched
(story #334's scope, not `fetch`-based).

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of `apps/core-api` and `libs/*`.
**Primary Dependencies**: `@landfall/net-policy` (or, if this story's implementation lands before
story #332's extraction merges, `@landfall/tenant-idp`'s current `safe-fetch`/`ip-policy` exports —
see research.md R1 for the sequencing decision), `@datadog/datadog-api-client@^1.60.0` (already a
dependency of `libs/signals`), `@landfall/integrations`. Zero new npm dependencies.
**Storage**: N/A — no new persisted state; this story changes request-time behavior only.
**Testing**: Jest unit tests (`libs/signals` Datadog plugin, `libs/integrations` adapter/`verify()`
tests) plus the existing `libs/signals`/`libs/integrations` suites re-run to prove `fetchImpl`
injection is unbroken (SC-003). A DNS-resolution-double test proves the save-time/read-time race is
actually closed (SC-002) — this needs a fake resolver injectable into the guarded fetch, which
`safe-fetch.ts` already supports for its own existing test suite.
**Target Platform**: Linux server (NestJS `core-api`), same as every other backend feature.
**Project Type**: Web service (NestJS monorepo, `apps/core-api` + `libs/signals` + `libs/integrations`).
**Performance Goals**: Adds one DNS resolution per Datadog HTTP request (metrics/logs queries happen
at the diagnosis agent's existing polling cadence, not per-frame) — same order of cost story #332
already accepted for `configure`/`health-check`, now paid per read instead of per save.
**Constraints**: MUST NOT change the response shape of a successful Datadog read (SC-004 requires the
RAW-passthrough contract, `rawResult(...)`, is unaffected). MUST NOT remove or weaken the
`VerifyContext.fetchImpl` test-injection seam (FR-003/SC-003). MUST NOT touch AWS/CloudWatch
construction paths (FR-009).
**Scale/Scope**: Two call sites gain the guard — `DatadogPlugin`'s HTTP layer and the shared
`verify()` default-fetch wiring (which covers `MockIntegrationAdapter` today and any future adapter's
unguarded `verify()` automatically, per FR-002).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. Adopts the same in-tree `@landfall/net-policy` guarded fetch
  story #332 adopts; no third-party SSRF library evaluated or needed (that evaluation was already
  done for the underlying policy by feature 043 and re-affirmed by epic #331). This plan's only new
  decision is *how* to inject that guard into the Datadog SDK's client construction (R2), not a new
  buy-vs-build call.
- **II. Security & Multi-Tenant Isolation First** — PASS, and this is the principle the story exists
  to serve: it closes the specific gap named in FR-004 (a save-time-only check is not a control, per
  043's own header) by re-validating at the moment of the actual outbound request, on every request,
  not once at save time.
- **III. Built for Scale & Statelessness From Day One** — PASS, no change: the guard is a pure
  per-request check plus a DNS resolution, safe under any number of replicas, no shared state added.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS / N/A. A read-time refusal is an
  ordinary "source unavailable" outcome on the existing diagnosis/live-metrics path (FR-007); nothing
  new is persisted or needs to become event-sourced.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. This is a read-path guard, not a new
  state-changing automation; no approval-gate surface is touched.
- **VI. Monorepo & Framework Discipline** — PASS. Changes land inside the existing `libs/signals`
  Datadog plugin and `libs/integrations`/`apps/core-api` `verify()` wiring; no new app, no new
  NestJS module, no bespoke guard framework.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. spec.md's FRs/SCs are testable; contracts below
  are the authoritative shape for the new `HttpLibrary` adapter and the default-`fetchImpl` wiring.

**No Complexity Tracking entries** — no principle is violated; adopting the existing guarded fetch at
a second call site is compliant reuse, not a deviation.

## Project Structure

### Documentation (this feature)

```text
specs/107-url-read-time-validate/
├── plan.md              # this file
├── research.md          # R1-R4: sequencing vs #332, Datadog HttpLibrary seam, default-fetchImpl wiring, redirect/DNS-double test strategy
├── data-model.md         # SafeFetchHttpLibrary shape, default-fetchImpl resolution order
├── quickstart.md         # manual smoke test: rebind-then-read refusal, fetchImpl override still works
├── contracts/
│   └── guarded-read-fetch.md   # SafeFetchHttpLibrary contract + default-fetchImpl resolution contract
└── tasks.md              # /speckit-tasks output (not created by this command)
```

### Source Code (repository root)

```text
libs/signals/src/plugins/datadog/
├── datadog.plugin.ts              # CHANGED — Configuration gets `httpApi: new SafeFetchHttpLibrary()`
├── safe-fetch-http-library.ts     # NEW — adapts @landfall/net-policy's safeFetch to datadog-api-client's HttpLibrary interface
└── safe-fetch-http-library.spec.ts # NEW

libs/integrations/src/
├── types.ts                        # unchanged (VerifyContext.fetchImpl seam already exists)
└── default-fetch.ts                # NEW — exports a guarded-fetch-backed default; resolves to safeFetch-adapted fetch when ctx.fetchImpl is absent

apps/core-api/src/integrations/
└── integrations.service.ts         # CHANGED — the call site(s) that build VerifyContext for real (non-test) verify()/health-check invocations pass the guarded default when no fetchImpl override is configured

libs/signals/src/plugins/datadog/
└── datadog.plugin.spec.ts          # CHANGED — new refusal + rebind-then-read cases

libs/integrations/test/
└── mock-adapter.spec.ts            # CHANGED (or created) — default-fetchImpl guard case, existing fetchImpl-injection cases unmodified

apps/core-api/test/integration/
└── integrations.integration-spec.ts # CHANGED — read-time refusal surfaces as "source unavailable", not an exception

tsconfig.base.json                  # unchanged if @landfall/net-policy path entry already added by #332; otherwise this story adds it (see research.md R1)
```

**Structure Decision**: No new library and no new NestJS module. The guard is added at the two named
call sites — `libs/signals`'s Datadog plugin (via a small SDK-specific adapter, `SafeFetchHttpLibrary`,
analogous to `oidc-client.factory.ts`'s `guardedFetch`) and `libs/integrations`'s shared `verify()`
default-fetch wiring — both consuming the single existing guarded-fetch implementation rather than
introducing a second one.

## Complexity Tracking

*No entries — Constitution Check above is a clean PASS with no deviation to justify.*
