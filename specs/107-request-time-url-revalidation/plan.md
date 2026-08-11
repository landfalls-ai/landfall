# Implementation Plan: Re-validate provider URLs at the moment of the outbound request

**Branch**: `107-request-time-url-revalidation` | **Date**: 2026-08-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/107-request-time-url-revalidation/spec.md`

## Summary

Story #332 (epic #331, `specs/106-url-ssrf-boundary/`) closed the save-time gap: a `url`-typed
provider config field is checked against the address policy before it is persisted. That check
proves nothing about what the value resolves to later — DNS is not fixed at save time. This
feature closes the second half of the epic: every `fetch`-based provider **read** path — today the
Datadog telemetry client and the mock/test integration adapter's health-check probe — routes its
outbound request through the same guarded network primitive (`@landfall/net-policy`'s
`resolveAndValidate`/`safeFetch`, extracted by #332) at the moment of the request, not only at
`configure`/`health-check` time. The approach adopts the exact pattern already proven at
`apps/core-api/src/tenant-idp/oidc-client.factory.ts`: wrap the guarded fetch to match whatever
shape the calling client expects, rather than placing a separate check beside the real request.
AWS/CloudWatch (a non-`fetch` SDK request path) is explicitly out of scope — story #334.

## Technical Context

**Language/Version**: TypeScript (Node.js), matching the rest of `apps/core-api`/`libs/*`
**Primary Dependencies**: `@landfall/net-policy` (from #332 — `resolveAndValidate`, `safeFetch`,
  `SafeFetchError`); `@datadog/datadog-api-client` (`^1.28.0`, already a dependency of
  `libs/signals`) — its custom-HTTP-library injection point is a Phase 0 research item, since the
  exact API differs from a plain `fetch` override; no new npm dependency
**Storage**: N/A — this feature reads no new data and persists nothing; it changes how an
  already-stored `apiBase`/`baseUrl` value is dialled, not how it is stored
**Testing**: `jest` (unit, existing per-lib `jest.config.ts`) + the existing Testcontainers
  integration suites this feature must not regress (`integrations.integration-spec.ts` and any
  Datadog-plugin integration coverage)
**Target Platform**: `apps/core-api` (NestJS) + `libs/signals` (Datadog plugin) +
  `libs/integrations` (mock adapter) — server-side only, no frontend change
**Project Type**: Backend library/service change within the existing NestJS monorepo
**Performance Goals**: No new latency budget beyond what `resolveAndValidate`'s DNS
  resolution + classification already costs on the existing `configure`/`health-check` path (#332)
  — this feature pays that same cost once per outbound read request, not once per save
**Constraints**: MUST NOT change the outcome for any already-permitted address (SC-004/FR-009);
  MUST preserve the `VerifyContext.fetchImpl` test-injection seam (FR-008); MUST NOT introduce a
  second address-classification implementation (inherits #332's SC-005 property by construction,
  since this feature only calls into `@landfall/net-policy`, never re-implements it)
**Scale/Scope**: Two call sites in scope (`libs/signals/src/plugins/datadog/datadog.plugin.ts`,
  `libs/integrations/src/mock-adapter.ts`); AWS/CloudWatch explicitly excluded (#334)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new dependency. Reuses `@landfall/net-policy` (#332,
  itself a verbatim extraction of already-adopted logic) rather than writing a second checker.
  For the Datadog SDK's own custom-fetch/HTTP-library seam, Phase 0 research evaluates the SDK's
  own documented extension point before writing any wrapper — the same "adopt the client's own
  injection point" posture the `oidc-client.factory.ts` precedent already uses for `openid-client`.
- **II. Security & Multi-Tenant Isolation First** — PASS; this feature's entire purpose is closing
  a security gap (validated-then-stale URL). No tenant-boundary change; every check runs inside
  the existing per-tenant credential-resolution path (`tenant-credential-resolver.ts`), unmodified.
- **III. Built for Scale & Statelessness From Day One** — PASS. No new state, no new stateful
  component; the check is a pure per-request operation with no cross-request memory beyond what
  `resolveAndValidate`'s own DNS resolution already does.
- **IV. Event-Sourced Truth & Immutable Auditability** — N/A/PASS. No timeline event, no new
  audit-relevant state-changing action — this is a read-path guard, and a refusal is logged the
  same way `ip-policy.ts`'s existing documented stance already logs a refusal (audit-log detail,
  never returned to the caller) — inherited from #332, not re-decided here.
- **V. Human-in-the-Loop for State-Changing Actions** — N/A. No state-changing action; this is a
  read guard, not a remediation or write path.
- **VI. Monorepo & Framework Discipline (NestJS)** — PASS. Changes land in existing
  `libs/signals`/`libs/integrations`/`apps/core-api` files; no new service, no new framework
  pattern beyond the already-proven guarded-fetch-wrapper shape.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. This plan follows specify → clarify → plan →
  tasks → analyze; FR-001–FR-010 are each independently testable; SC-001–SC-005 are measurable.
- **Integration documentation (v1.1.0)** — N/A. This feature changes no externally-facing
  integration's setup surface (no new provider, no new customer-configured field) — it hardens an
  existing internal request path. No docs-site FR required.

No violations. No Complexity Tracking entries needed.

## Project Structure

### Documentation (this feature)

```text
specs/107-request-time-url-revalidation/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md         # Phase 1 output (/speckit-plan command)
├── contracts/            # Phase 1 output (/speckit-plan command)
└── tasks.md              # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/net-policy/                          # from #332 — consumed, not modified, by this feature
├── src/{ip-policy,safe-fetch,index}.ts

libs/signals/
└── src/plugins/datadog/
    └── datadog.plugin.ts                 # DatadogPlugin — gains a guarded HTTP-library wrapper

libs/integrations/
└── src/
    └── mock-adapter.ts                   # MockIntegrationAdapter.verify() — fetch call re-routed

apps/core-api/
└── src/
    ├── signals/tenant-credential-resolver.ts   # unchanged — still resolves apiBase; the VALUE
    │                                            # it returns is what gets re-validated downstream
    └── tenant-idp/oidc-client.factory.ts        # reference pattern only — not modified

libs/integrations/
└── test/
    └── mock-adapter.spec.ts (new/extended)      # request-time refusal coverage

libs/signals/
└── test/
    └── datadog.plugin.spec.ts (new/extended)    # request-time refusal coverage
```

**Structure Decision**: No new library, no new app, no migration. This is a targeted change to
two existing `fetch`-shaped read call sites plus (if Phase 0 research finds the Datadog SDK
needs one) a small adapter file inside `libs/signals` wrapping `@landfall/net-policy`'s guarded
fetch to the SDK's own HTTP-library interface — mirroring `oidc-client.factory.ts`'s existing
`guardedFetch` shape rather than introducing a new pattern.

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

No violations — table intentionally omitted.
