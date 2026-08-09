# Implementation Plan: Coralogix Source Plugin

**Branch**: `074-coralogix-source-plugin` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/074-coralogix-source-plugin/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Add a `CoralogixPlugin` implementing the existing read-only `SourcePlugin` port
(`libs/signals/src/plugins/plugin.ts`), alongside the existing `CloudWatchPlugin`/`DatadogPlugin`.
It authenticates with the organization's already-stored `apiKey`+`domain` (feature 018g's
Coralogix integration), calling Coralogix's real DataPrime query endpoint
(`POST https://api.<domain>/api/v1/dataprime/query`, Bearer auth) directly via `fetch` — no SDK
exists for Coralogix, so this mirrors `coralogix-adapter.ts`'s own `verify()` implementation
rather than introducing a new dependency. Two operations are exposed: a **discovery** read (a
DataPrime query surfacing recent application/subsystem activity, since Coralogix has no separate
catalog endpoint) and a **query** read (an investigator-supplied DataPrime or Lucene query),
both returning Coralogix's raw JSON response verbatim inside the existing `RawResult` envelope.
Wiring is three small additive edits: a `coralogix?` slot on `SignalsProxyConfig`
(`libs/signals/src/proxy/proxy.ts`), a `coralogix: 'coralogix'` entry in `SOURCE_TO_INTEGRATION`
plus its `buildRegistry()` branch (`apps/core-api/src/signals/tenant-credential-resolver.ts`), and
a `coralogixApiBase()` helper mirroring the existing `datadogApiBase()`. No migration, no new
credential field, no new endpoint — every tenant-isolation, caching, and ambiguity-refusal
guarantee is inherited unchanged from feature 046.

## Technical Context

**Language/Version**: TypeScript (NestJS backend) — matches the rest of the monorepo.
**Primary Dependencies**: None new. Uses the platform's existing `fetch` (already used by
`coralogix-adapter.ts`'s `verify()`) rather than a Coralogix SDK — none is published for Node
with DataPrime query support, and the existing adapter already proved `fetch` is sufficient for
this provider's API shape.
**Storage**: N/A — reuses the existing stored Coralogix connection (feature 018g/046); no schema
change.
**Testing**: Jest via Testcontainers integration specs — `libs/signals` has no unit-test directory
today (verified: `CloudWatchPlugin`/`DatadogPlugin` dispatch behavior is exercised entirely
through `apps/core-api/test/integration/signals.integration-spec.ts`'s local mock-HTTP-server
pattern, e.g. `startDatadogStub()`); this feature follows that exact convention with a new
`startCoralogixStub()` rather than introducing a new unit-test location. Plus extension of the
existing structural specs (`signals-readonly.integration-spec.ts`, `tenant-isolation.spec.ts`-style
outbound-boundary interception, `sc010-no-bespoke-wiring.spec.ts`, `no-env-credentials.spec.ts`)
to include `coralogix` in their already-parameterized checks.
**Target Platform**: Linux server (`apps/core-api`), reached via `libs/signals`.
**Project Type**: Backend library addition (existing monorepo lib + small core-api wiring).
**Performance Goals**: No specific new target — matches the existing plugins' behavior (a single
outbound HTTPS request per operation, no polling, no background work).
**Constraints**: MUST NOT normalize the Coralogix response (feature 013 FR-005); MUST NOT expose
any mutating operation (enforced tree-wide by `signals-readonly.integration-spec.ts`'s verb scan);
MUST degrade to `partial: true` + `error` on any failure, never throw past the registry boundary.
**Scale/Scope**: One new plugin class + two small, additive wiring edits; no change to any other
plugin's behavior.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: Evaluated adopting a Coralogix SDK — none exists for Node with
  DataPrime query support (only log-shipping SDKs, unrelated to this read path); direct `fetch`
  against Coralogix's documented REST API mirrors the pattern the existing, already-shipped
  `coralogix-adapter.ts` uses for `verify()`. No new dependency. PASS.
- **II. Security & Multi-Tenant Isolation First**: Credentials are resolved per-organization by
  the existing `TenantCredentialResolver`/feature-046 machinery (unchanged); the plugin itself
  holds only the one connection's key in a private field, exactly like `DatadogPlugin`. Isolation
  is asserted at the outbound request boundary (SC-004), matching feature 046's own proof method.
  PASS.
- **III. Built for Scale & Statelessness**: The plugin is stateless per-request, holds no
  cross-request cache of its own (the existing 60s credential cache is the only cache, unchanged).
  PASS.
- **IV. Event-Sourced Truth & Immutable Auditability**: A telemetry read is not incident-domain
  state and produces no timeline event, consistent with `CloudWatchPlugin`/`DatadogPlugin`'s
  existing behavior — the `RawResult` envelope itself carries provenance (source/operation/
  params/fetchedAt), which is the established provenance mechanism for this class of read. PASS.
- **V. Human-in-the-Loop**: N/A — read-only, no state-changing action anywhere in this feature.
  PASS.
- **VI. Monorepo & Framework Discipline**: Implemented entirely inside the existing
  `libs/signals` plugin set and `apps/core-api/src/signals` wiring — no new service, no new
  module. PASS.
- **VII. Spec-Driven, Test-Backed Delivery**: Every FR maps to an acceptance scenario; extends
  (rather than duplicates) the existing structural test suites that already parametrize over the
  plugin set. PASS.

No Complexity Tracking entries required.

## Project Structure

### Documentation (this feature)

```text
specs/074-coralogix-source-plugin/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/signals/src/
├── plugins/
│   ├── coralogix/
│   │   └── coralogix.plugin.ts        # NEW — CoralogixPlugin implementing SourcePlugin
│   └── index.ts                        # export CoralogixPlugin + its config type
└── proxy/proxy.ts                      # SignalsProxyConfig gains `coralogix?: CoralogixPluginConfig`;
                                         #   createPluginRegistry() registers it when present

apps/core-api/src/signals/
├── tenant-credential-resolver.ts       # SOURCE_TO_INTEGRATION gains coralogix→coralogix;
│                                        #   buildRegistry() gains a coralogix branch;
│                                        #   new coralogixApiBase() helper (mirrors datadogApiBase())
└── tenant-isolation.spec.ts            # extended: a coralogix outbound-boundary isolation case

apps/core-api/test/integration/
├── signals.integration-spec.ts           # NOTE: `libs/signals` itself has NO unit-test directory
│                                          #   today (verified) — CloudWatch/Datadog plugin dispatch
│                                          #   behavior is exercised entirely here, via a local
│                                          #   `startDatadogStub()`-style mock HTTP server. This
│                                          #   feature adds a matching `startCoralogixStub()` and a
│                                          #   new "Coralogix plugin (mock endpoint)" describe block,
│                                          #   following the exact existing pattern — no new test
│                                          #   directory/convention introduced.
└── signals-readonly.integration-spec.ts   # buildRegistry() helper extended to include coralogix
                                            #   so its tree-wide checks cover the new plugin
```

**Structure Decision**: Purely additive — a new plugin file alongside the two existing ones, plus
small, additive edits to the exact three places every prior source (CloudWatch, Datadog) already
had to touch. No new library, no new app.

## Complexity Tracking

> **Fill ONLY if Constitution Check has violations that must be justified**

*No violations — table intentionally omitted.*
