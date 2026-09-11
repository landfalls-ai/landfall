# Implementation Plan: Guard the AWS endpoint override at the SDK request-handler seam

**Branch**: `334-aws-endpoint-guard` | **Date**: 2026-09-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/334-aws-endpoint-guard/spec.md` (GitHub issue #334, epic #331)

## Summary

Twelve AWS SDK client constructions — the STS client `aws-adapter.ts`'s `verify()`/`resolveCredentials`
build (covering both the connection's own role and feature 079's chained member-account role), and
eleven clients across the CloudWatch (five clients), GuardDuty, Security Hub, and WAFv2 (two
region-scoped clients) signals plugins — all dial an admin-supplied `endpoint` override with no address
check at the moment of connection (research.md R1, a materially larger and more accurately-verified
count than the epic's own three-item summary). Because the AWS SDK v3 never calls `globalThis.fetch`
(confirmed against the installed `@smithy/node-http-handler` package), story #333's `guardedFetch`
mechanism does not transfer; this plan instead adds a new `guardedNodeHttpHandler` to
`@landfall/net-policy`, implementing the SDK's own `HttpHandler` interface — the exact seam feature
046's `tenant-isolation.spec.ts` already intercepts to prove per-tenant credential isolation — and wires
it into every one of the 10 client-config objects as their `requestHandler` (corrected count, S4 — see spec.md Clarifications). A refusal throws before
a real `NodeHttpHandler` is constructed, propagating through each caller's EXISTING failure handling
(`aws-adapter.ts`'s own catch in `verify()`, `PluginRegistry.invoke()`'s catch-and-wrap for every
signals-plugin read) with zero new error-handling code — the identical finding story #333's R4 made for
the `fetch`-based paths. Story #332's dev/CI exemption (`AppConfigService.integrations.allowInsecureUrls`)
is reused unchanged, not re-derived.

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of `apps/core-api` and `libs/*`.
**Primary Dependencies**: `@landfall/net-policy` (story #332/#333 — `resolveAndValidate`, the dev
exemption, and the new `guardedNodeHttpHandler`), `@aws-sdk/client-sts`, `@smithy/node-http-handler` /
`@smithy/types` (existing transitive dependencies of the already-installed AWS SDK packages — zero new
npm dependency), `@landfall/integrations`, `@landfall/signals`.
**Storage**: N/A — no new persisted state (see data-model.md).
**Testing**: Jest unit tests (`libs/net-policy` for `guardedNodeHttpHandler`, in the exact
outbound-interception shape `tenant-isolation.spec.ts` already established), extending that same test
file's `interceptOutbound()` pattern to also assert a forbidden endpoint never reaches the point where
a real `requestHandler` would be invoked; `libs/integrations` for `aws-adapter.ts`'s `verify()`/
`resolveCredentials` refusal cases.
**Target Platform**: Linux server (NestJS `core-api`), same as every other backend feature.
**Project Type**: Web service (NestJS monorepo, `apps/core-api` + `libs/*`).
**Performance Goals**: Adds at most one DNS resolution per AWS SDK client construction with a non-blank
`endpoint` — negligible relative to the AWS API call itself; zero added cost when `endpoint` is blank
(the common case, real AWS), per FR-004/FR-009.
**Constraints**: MUST NOT change behavior for a blank/absent `endpoint` or a permitted one (FR-004/
FR-009). MUST NOT weaken AWS's own credential-failure error text (FR-006). MUST NOT introduce a second
address-classification implementation or a second exemption mechanism (FR-003/FR-007). MUST cover all
10 current call sites (S4-corrected count) via one shared construction-time mechanism, not 10 enumerated checks
(FR-002).
**Scale/Scope**: 10 current call sites (S4-corrected count) gain coverage; the mechanism is construction-seam-based so a
future thirteenth AWS-backed client (a new plugin, or a new client inside an existing one) is covered
automatically once it is built through the same guarded `requestHandler` wiring pattern (US3/SC-005).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. Adopts the AWS SDK's own documented `requestHandler` extension
  point (the same seam feature 046 already proved isolation at) and the existing `@landfall/net-policy`
  address policy — no new address-classification logic, no third-party SSRF filter re-evaluated (the
  epic's own Constitution Check already did that evaluation for the underlying policy).
- **II. Security & Multi-Tenant Isolation First** — PASS, and this closes the one provider field the
  `fetch`-based guard stories (#332/#333) structurally cannot reach, because the AWS SDK never calls
  `globalThis.fetch`.
- **III. Built for Scale & Statelessness From Day One** — PASS, no change: no new state; the guard is a
  pure per-request check inside a request handler, safe under any number of replicas.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. A refusal's resolved address is
  audit-log-only, never returned to the caller, mirroring stories #332/#333's established precedent;
  nothing new is persisted.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. A read/verify-path guard, not a new
  state-changing automation.
- **VI. Monorepo & Framework Discipline** — PASS. Changes land inside existing libraries
  (`libs/net-policy`, `libs/integrations`, `libs/signals`); no new service, no bespoke guard framework.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. FRs/SCs are testable; `contracts/guarded-node-http-handler.md`
  is the authoritative shape, with one open implementation-detail item explicitly flagged for the first
  implementation task to resolve and record (the same discipline story #333's R2 correction modeled) —
  not an unresolved ambiguity left silent.

**No Complexity Tracking entries** — no principle is violated; the one architectural choice (a new,
SDK-specific guarded request handler, since `guardedFetch` cannot transfer) is Constitution-compliant
reuse of the existing policy at a new, necessary seam, not a deviation.

## Project Structure

### Documentation (this feature)

```text
specs/334-aws-endpoint-guard/
├── plan.md              # this file
├── research.md           # R1-R6: full call-site inventory, requestHandler seam, optional dedup
│                          #   refactor, exemption reuse, failure propagation, sibling-story scope
├── data-model.md         # guardedNodeHttpHandler(), no new persisted entity, full call-site table
├── quickstart.md         # manual smoke test: refused/permitted endpoint, verify()/plugin reads, prod clamp
└── contracts/
    └── guarded-node-http-handler.md   # the HttpHandler-shaped guard + its one open implementation item
```

### Source Code (repository root)

```text
libs/
├── net-policy/                        # from stories #332/#333 (dependency, extended here)
│   └── src/
│       ├── index.ts                   # CHANGED — export guardedNodeHttpHandler
│       └── guarded-node-http-handler.ts  # NEW — see contracts/guarded-node-http-handler.md
│
├── integrations/
│   └── src/aws-adapter.ts             # CHANGED — defaultStsFactory's STSClient gains
│                                       #   requestHandler: guardedNodeHttpHandler(opts) when
│                                       #   endpoint is set
│
└── signals/
    └── src/plugins/
        ├── cloudwatch/cloudwatch.plugin.ts  # CHANGED — shared clientConfig gains requestHandler
        ├── guardduty/guardduty.plugin.ts    # CHANGED — same
        ├── securityhub/securityhub.plugin.ts # CHANGED — same
        └── wafv2/wafv2.plugin.ts             # CHANGED — both regional/cloudfront clients

apps/core-api/src/signals/
└── tenant-isolation.spec.ts           # CHANGED (extended, not replaced) — new cases asserting a
                                         #   forbidden endpoint is refused before interceptOutbound()'s
                                         #   fake requestHandler would even be reached

tsconfig.base.json                     # unchanged (net-policy path entry already added by story #332)
```

**Structure Decision**: No new app, no new module. Changes are additive inside two existing libraries
and (optionally, per research.md R3) a small shared-config-builder addition inside `libs/signals`'s
existing plugin files — following the exact placement stories #332/#333 already established for
`@landfall/net-policy`.

## Complexity Tracking

*No entries — Constitution Check above is a clean PASS with no deviation to justify.*
