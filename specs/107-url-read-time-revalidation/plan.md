# Implementation Plan: Re-validate provider URLs at the moment of the outbound request

**Branch**: `107-url-read-time-revalidation` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/107-url-read-time-revalidation/spec.md` (GitHub issue #333, epic #331)

## Summary

**Updated 2026-09-11 — scope widened and one mechanism corrected, per spec.md Clarifications and
research.md R2/R7.** The plan below is the corrected version; see those sections for what changed and why.

Six `fetch`-shaped read paths now dial an admin-supplied provider URL with no re-check at the moment
of the actual outbound call (two named when this spec was first written 2026-08-11; four more —
Grafana, Loki, Prometheus, the generic MCP-server source — shipped since and were found by
re-verifying against current `dev`, research.md R7): `DatadogPlugin`'s SDK client
(`libs/signals/src/plugins/datadog/datadog.plugin.ts:63`, fed `apiBase` verbatim), the mock adapter's
direct `fetch` (`libs/integrations/src/mock-adapter.ts:25`, which also carries the organization's API
key as a bearer token), and four signals plugins that already share one generalized injection seam,
`FactoryDeps.fetchImpl` (`libs/signals/src/plugins/factory.ts`), threaded through
`TenantCredentialResolver.deps()` but currently left unguarded there. Story #332 closes the
*save-time* gap for these same fields; this plan closes the *read-time* gap that makes that save-time
check durable rather than a five-month-wide race (per 043's own `safe-fetch.ts` header).

Three mechanisms, not two: (1) a new shared `guardedFetch` adapter in `@landfall/net-policy`
(extracted from an existing, already-working pattern at
`apps/core-api/src/tenant-idp/oidc-client.factory.ts:161-179`, not invented here); (2) the Datadog SDK
client passes `guardedFetch` as `client.createConfiguration({ fetch: ... })`'s custom-fetch option —
corrected from the original design (research.md R2): `Configuration.httpApi` is `readonly` on the
actually-installed SDK version (1.60.0), so the originally-planned post-construction `httpApi`
assignment would not work; the SDK's own simpler, already-provided `fetch` config option is used
instead, needing no custom `HttpLibrary` class; (3) `TenantCredentialResolver.deps()` gains one new
`fetchImpl` field wrapping `guardedFetch`, which — because Grafana/Loki/Prometheus/MCP-server already
defer to `deps.fetchImpl` when supplied — covers all four with this one change and zero change to any
of those four plugin/factory files (research.md R7); the mock adapter's production default (when
`VerifyContext.fetchImpl` is not supplied) is separately routed through `guardedFetch` too, preserving
that test seam exactly. A refusal is a thrown `SafeFetchError`, which both existing consumers
(`PluginRegistry.invoke()`, `IntegrationRegistry.runHealthCheck`) ALREADY catch and convert into their
standard "source unavailable"/"failed" outcome shapes — verified by reading both call chains directly,
not assumed — so no new error-handling code is needed for FR-008. The AWS SDK path is explicitly out
of scope (sibling story #334, a different mechanism entirely); Buzz's relay-client read path is out of
scope too (research.md R7 — a genuinely different wiring shape, flagged back to the epic rather than
silently folded in or silently dropped).

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of `apps/core-api` and `libs/*`.
**Primary Dependencies**: `@landfall/net-policy` (new lib from story #332 — `resolveAndValidate`,
`safeFetch`, `SafeFetchError`), `@landfall/signals`, `@landfall/integrations`, `@datadog/datadog-api-client`
(existing) — all in-repo or already-present; zero new npm dependencies.
**Storage**: N/A — no new persisted state (see data-model.md).
**Testing**: Jest unit tests (`libs/net-policy` for `guardedFetch`, `libs/signals` for the Datadog
plugin's custom-`fetch` wiring and, in `apps/core-api/src/signals`, `TenantCredentialResolver.deps()`'s
new `fetchImpl` covering Grafana/Loki/Prometheus/MCP-server, `libs/integrations` for the mock
adapter's guarded path), reusing `safeFetch`'s existing hostile-server test pattern
(`classifyAddressOverride`) for the redirect/DNS-rebinding cases, plus a regression run of the
existing tenant-IdP `oidc-client.factory` suite (R1's dedup) and every adapter test that injects
`VerifyContext.fetchImpl`/`FactoryDeps.fetchImpl`.
**Target Platform**: Linux server (NestJS `core-api`), same as every other backend feature.
**Project Type**: Web service (NestJS monorepo, `apps/core-api` + `libs/*`).
**Performance Goals**: Adds at most one DNS resolution per outbound request per `fetch`-based
provider call — negligible relative to the network call itself; no added latency on the happy path
beyond what `safeFetch` already costs the sibling tenant-IdP flows.
**Constraints**: MUST NOT change the behavior of a URL that still resolves to a permitted address
(FR-009). MUST preserve `VerifyContext.fetchImpl` exactly (FR-007/SC-004). MUST NOT touch the AWS
SDK path (FR-012, sibling story #334). MUST NOT introduce a second implementation of address
classification or guarded fetch (FR-010) — this is also why `oidc-client.factory.ts`'s existing
private copy is refactored to delegate rather than left to diverge from the new shared one.
**Scale/Scope**: Six call sites gain read-time coverage today (Datadog, mock adapter, Grafana, Loki,
Prometheus, generic MCP-server source — up from the two named when this spec was first drafted,
research.md R7), via three mechanisms (`guardedFetch` at the Datadog SDK's `fetch` option, the mock
adapter's production default, and one `TenantCredentialResolver.deps().fetchImpl` change covering the
other four at once); the shared `guardedFetch` wrapper and the `FactoryDeps.fetchImpl` seam are each
usable by any future `fetch`-based provider path with zero new adaptation code.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. Adopts the exact `guardedFetch`-over-`safeFetch` pattern
  `oidc-client.factory.ts` already proved for feature 043, and the `@landfall/net-policy` library
  story #332 is extracting — no new address-classification logic, no third-party SSRF filter
  re-evaluated (the epic's own Constitution Check already did that evaluation; not repeated here).
- **II. Security & Multi-Tenant Isolation First** — PASS, and this is the feature's whole point: it
  closes the specific race 043's own `safe-fetch.ts` header names (validate-then-connect-by-hostname
  consults the resolver twice), for the six `fetch`-shaped provider paths (research.md R7) story
  #332's save-time check cannot protect on its own.
- **III. Built for Scale & Statelessness From Day One** — PASS, no change: no new state; the guard
  is a pure per-request check, safe under any number of replicas.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS/N/A. No new persisted data. A
  read-time refusal is reported through the existing `RawResult.error`/`HealthResult.detail`
  fields, which are not new audit surfaces introduced by this feature.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. This is a read-path guard, not a new
  state-changing automation.
- **VI. Monorepo & Framework Discipline** — PASS. Changes land inside existing libraries
  (`libs/net-policy`, `libs/signals`, `libs/integrations`) and one existing `apps/core-api` file
  (`tenant-idp/oidc-client.factory.ts`, refactored not redesigned); no new service, no bespoke guard.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. FRs/SCs are testable; `contracts/guarded-fetch.md`
  and `contracts/datadog-http-library.md` (corrected 2026-09-11 — no longer a custom `HttpLibrary`
  class, see research.md R2) are the authoritative shapes; the existing `safeFetch` adversarial
  battery (moved to `libs/net-policy` by story #332) is the regression gate for redirect/DNS-rebinding
  behavior, extended to cover all six current call sites (research.md R7).
- **Integration documentation (v1.1.0)** — N/A. This feature changes how an already-documented
  integration's stored URL is dialled; it adds no new externally-facing integration and changes no
  customer-visible setup step, so no docs-site change is required.

**No Complexity Tracking entries** — no principle is violated; the one architectural choice (a
shared `guardedFetch` wrapper, plus refactoring `oidc-client.factory.ts`'s existing private copy to
delegate to it) is Constitution-compliant dedup, not a deviation.

## Project Structure

### Documentation (this feature)

```text
specs/107-url-read-time-revalidation/
├── plan.md              # this file
├── research.md           # R1-R6: shared guardedFetch wrapper, Datadog httpApi injection,
│                          #   mock-adapter wiring, error propagation, redirects, story-#332 dependency
├── data-model.md         # derived guardedFetch()/DatadogHttpLibrary, no new persisted entity
├── quickstart.md         # manual smoke test: working config unaffected, DNS-rebind refusal,
│                          #   mock-adapter credential protection, redirect refusal, seam preserved
├── contracts/
│   ├── guarded-fetch.md            # guardedFetch() behavior + callers (incl. the oidc dedup)
│   └── datadog-http-library.md     # the Configuration.httpApi override + its fallback
└── tasks.md              # /speckit-tasks output (not created by this command)
```

### Source Code (repository root)

```text
libs/
├── net-policy/                        # from story #332 (dependency, not created here)
│   └── src/
│       ├── index.ts                   # CHANGED — export guardedFetch
│       └── guarded-fetch.ts           # NEW — guardedFetch(), see contracts/guarded-fetch.md
│
├── signals/
│   └── src/plugins/datadog/
│       └── datadog.plugin.ts          # CHANGED (CORRECTED 2026-09-11, research.md R2) —
│                                       #   client.createConfiguration({ ..., fetch: (input, init) =>
│                                       #   guardedFetch(input, init, {allowInsecureHttp}) }); NO new
│                                       #   file — the originally-planned datadog-http-library.ts /
│                                       #   DatadogHttpLibrary class is not needed once verified
│                                       #   against the installed SDK version (1.60.0)
│
└── integrations/
    ├── src/mock-adapter.ts            # CHANGED — production default routes through guardedFetch
    └── test/mock-adapter.spec.ts      # CHANGED — new refused-address / credential-not-sent cases
                                         #   added; existing fetchImpl-injecting cases unmodified

apps/core-api/src/signals/
└── tenant-credential-resolver.ts      # CHANGED — two changes: (1) thread allowInsecureUrls into
                                         #   DatadogPluginConfig construction (story #332's existing
                                         #   config surface); (2) NEW (research.md R7) — deps()
                                         #   gains a `fetchImpl` field wrapping guardedFetch, which
                                         #   Grafana/Loki/Prometheus/the generic MCP-server source
                                         #   already read from FactoryDeps.fetchImpl with zero change
                                         #   to any of those four plugin/factory files

apps/core-api/src/tenant-idp/
├── oidc-client.factory.ts             # CHANGED — private guardedFetch delegates to
│                                       #   @landfall/net-policy's guardedFetch (R1 dedup)
└── oidc-client.factory.spec.ts        # unmodified — regression gate for the R1 refactor

tsconfig.base.json                     # unchanged (net-policy path entry added by story #332)
```

**Structure Decision**: No new app, no new module. Changes are additive/refactoring inside two
existing libraries and two existing `apps/core-api` files (down from three libraries/files in the
original 2026-08-11 draft, since the corrected Datadog mechanism needs no new file and the single
`deps()` change in `tenant-credential-resolver.ts` covers four plugins at once), following the exact
placement story #332 already established for `@landfall/net-policy`.

## Complexity Tracking

*No entries — Constitution Check has no unjustified violations.*
