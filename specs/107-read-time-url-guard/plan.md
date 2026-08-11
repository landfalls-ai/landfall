# Implementation Plan: Read-Time URL Guard for Fetch-Based Provider Paths

**Branch**: `107-read-time-url-guard` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/107-read-time-url-guard/spec.md`

## Summary

Story #333 (Epic #331). Two `fetch`-shaped provider read paths — the Datadog plugin's investigation-time queries and the mock/template provider's health-check fetch — currently build their outbound requests from an organization-supplied address with no address check at the moment of the actual network call. Sibling story #332 checks the address once, at `configure`/`health-check` time; this story makes that check honest by re-running it every time the address is actually dialled, closing the DNS-rebinding race 043's own `safe-fetch.ts` header names. The mechanism is not new: `libs/tenant-idp/src/safe-fetch.ts` + `ip-policy.ts` (feature 043) already implement the exact control needed — scheme pinning, hostname/address classification, per-redirect-hop re-validation, resolve-once-then-connect-to-the-validated-address — and `apps/core-api/src/tenant-idp/oidc-client.factory.ts:178` already shows the adoption pattern (inject a `safeFetch`-backed adapter as the library's own network layer). This story generalizes that one-off private adapter into a small reusable "guarded fetch" function and wires it into the two in-scope paths as their **default** network layer, while leaving the existing `VerifyContext.fetchImpl` / constructor-injected `fetch` test seams completely untouched. Verified during research: both integration points already accept a standard `fetch`-shaped function (`@datadog/datadog-api-client`'s `ConfigurationParameters.fetch`, and `mock-adapter.ts`'s `ctx.fetchImpl ?? globalThis.fetch`), and both existing call sites (`PluginRegistry.invoke()`, `IntegrationRegistry.runHealthCheck()`) **already** catch any thrown error into a non-crashing envelope — so User Story 2 (refusal surfaces as an ordinary unavailable source) needs zero new plumbing at the diagnosis-agent layer, only a distinguishable thrown error at the guard itself.

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of `core-api`/`libs`.
**Primary Dependencies**: `@datadog/datadog-api-client` (already a dependency of `libs/signals`); `libs/tenant-idp`'s existing `safeFetch`/`resolveAndValidate`/`ip-policy` (feature 043) — reused, not reimplemented. No new npm dependency.
**Storage**: N/A — this feature reads existing stored provider config (`IntegrationConfigValues`/`DatadogPluginConfig`), it does not add or change persisted data.
**Testing**: `node --test` / Jest unit tests for the pure guarded-fetch adapter and per-plugin wiring (mirroring `libs/tenant-idp`'s existing `safe-fetch.spec.ts` SSRF battery pattern), plus the existing `apps/core-api/test/integration` Testcontainers suite for end-to-end coverage of the datadog plugin and mock-adapter's read path.
**Target Platform**: `apps/core-api` (NestJS service) + the `libs/signals` and `libs/integrations` libraries it composes.
**Project Type**: Backend library + service change (no frontend surface).
**Performance Goals**: No new performance target — a guarded read must not add materially more latency than the DNS resolution + TCP connect it already pays for; the existing `timeoutMs`/`maxBytes` budgets in `safeFetch` already bound worst case.
**Constraints**: MUST NOT change the observable behavior of an allowed (non-refused) read (spec SC-005). MUST NOT break `VerifyContext.fetchImpl`/constructor-injected test seams (spec FR-010/SC-004). MUST NOT touch the AWS/CloudWatch path (spec FR-013 — sibling story #334).
**Scale/Scope**: Two call sites (`DatadogPlugin`, `MockIntegrationAdapter`) plus one new small shared adapter function; no schema change, no new endpoint, no new feature flag.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. This story adopts the in-tree `safe-fetch`/`ip-policy` control (already evaluated and chosen over third-party SSRF filters by feature 043, reaffirmed by epic #331's own Constitution check) rather than writing a second implementation. No new npm dependency.
- **II. Security & Multi-Tenant Isolation First** — PASS; this story *is* a security hardening pass closing a documented SSRF/DNS-rebinding gap (epic #331). No tenant-isolation regression: the guard applies per-request using that request's own stored config, never shared state across tenants.
- **III. Built for Scale & Statelessness** — PASS. The guard is a pure per-request check with no new durable or shared in-process state (no new cache, no new singleton); it composes cleanly with the plugin registry's existing per-tenant, per-connection construction (feature 046/079).
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A for durable state (no new persisted entity). A read-time refusal is logged server-side (mirroring `safe-fetch.ts`'s existing `SafeFetchError` reason taxonomy) for operator diagnosis; it is not a timeline event, consistent with how `oidc-client.factory.ts` already logs `safeFetch` refusals today (a warn-level log, not a domain event).
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. This is a read-only guard on read-only provider operations (`SourcePlugin.invoke()` and `IntegrationAdapter.verify()` are both read-only by contract); nothing here writes to a tenant's external system.
- **VI. Monorepo & Framework Discipline** — PASS. Change is confined to existing `libs/signals`, `libs/integrations`, and (for the shared adapter) either `libs/tenant-idp` or the sibling story #332's planned `libs/net-policy` extraction — no new app, no new service.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. Every acceptance scenario in spec.md has a corresponding task with a test (Phase 2). The existing adapter test suites that inject `fetchImpl`/`fetch` are a named, explicit regression gate (SC-004).

No violations. No Complexity Tracking entry needed.

## Project Structure

### Documentation (this feature)

```text
specs/107-read-time-url-guard/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/
├── tenant-idp/src/            # EXISTING — safeFetch/resolveAndValidate/ip-policy (043).
│                               # Import source for the guarded-fetch adapter, unless
│                               # sibling story #332's libs/net-policy extraction has
│                               # already landed on this branch's base at implementation
│                               # time — see research.md R1 for the resolution order.
├── signals/src/
│   ├── plugins/datadog/
│   │   └── datadog.plugin.ts  # MODIFIED — DatadogPluginConfig gains an optional `fetch`;
│   │                          # constructor passes it (or the guarded default) into
│   │                          # client.createConfiguration({ fetch }).
│   └── proxy/proxy.ts         # UNCHANGED signature — SignalsProxyConfig.datadog already
│                               # threads through to DatadogPluginConfig.
├── integrations/src/
│   ├── mock-adapter.ts        # MODIFIED — the `f = ctx.fetchImpl ?? globalThis.fetch`
│   │                          # fallback becomes `ctx.fetchImpl ?? guardedFetch`.
│   └── net-fetch.ts           # NEW (or under libs/tenant-idp, see research.md R1) — the
│                               # shared guarded-fetch adapter, generalized from
│                               # oidc-client.factory.ts's private `guardedFetch` method.
apps/core-api/src/
└── tenant-idp/
    └── oidc-client.factory.ts # UNCHANGED behavior — its own `guardedFetch` method may be
                                 # re-pointed at the new shared adapter (dedup), but this is
                                 # a pure refactor with the existing OIDC test suite as the
                                 # regression gate; not required for this story's own ACs.
```

**Structure Decision**: No new app, no new top-level library. The shared guarded-fetch adapter lands as a new small file inside whichever library already owns the address-policy primitives at implementation time (`libs/tenant-idp` today; `libs/net-policy` if sibling story #332 has landed first — research.md R1 names the exact resolution). `libs/signals` and `libs/integrations` each gain one new import edge to that library; no other module graph change.

## Complexity Tracking

*No violations — table intentionally empty.*
