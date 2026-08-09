# Implementation Plan: GitHub deployments + workflow runs as a change source

**Branch**: `078-github-change-source` | **Date**: 2026-08-09 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/078-github-change-source/spec.md` (GitHub issue landfalls-ai/landfall#286, epic #284). Depends on #285 (`specs/077-change-source-capability/`) for the `change` capability and the `ChangeSourceRead` port.

## Summary

Adds `GitHubIntegrationAdapter` (a new provider in the existing `@landfall/integrations` adapter
framework, declaring the `change` capability from #285) plus a `GitHubChangeSource` implementation
of #285's `ChangeSourceRead` port. Given an entity explicitly mapped by an administrator to a
GitHub `owner/repo`, it reads GitHub's Deployments API first and falls back to the Workflow Runs
API, returning the provider's raw JSON with the environment/timestamp preserved and a marker
recording which of the two answered. Credentials (a PAT or GitHub App installation token) resolve
through the same per-tenant `TenantCredentialResolver` every other provider uses, extended by
#285's `SOURCE_TO_INTEGRATION`-style vocabulary with a new `github: 'github'` entry.
`verify()` authenticates via GitHub's scope-free `GET /rate_limit` endpoint. No write-capable
GitHub call exists anywhere in the adapter. No new database table — the entity→repository mapping
is stored as a JSON-encoded value on the GitHub connection's own config (the same
`IntegrationConfigValues` bag every adapter already uses), never inferred.

## Technical Context

**Language/Version**: TypeScript 5.x (Node.js), NestJS on `apps/core-api`; the adapter itself is
framework-agnostic inside `@landfall/integrations`.
**Primary Dependencies**: `@landfall/integrations` (adapter port, extended per #285), `@landfall/signals`
(`RawResult` envelope), the existing per-tenant `TenantCredentialResolver`/`SecretsBackend` (046/041).
No new npm dependency — GitHub's REST API is called via the same injected-`fetch` pattern already
used by `CoralogixIntegrationAdapter`/`DatadogIntegrationAdapter`, not an SDK.
**Storage**: N/A — no migration. The entity→repository mapping rides the existing
`IntegrationConfigValues` JSON bag already persisted per connection (041's `integration_configs`);
no schema change.
**Testing**: Jest unit tests (`libs/integrations/test/github-adapter.spec.ts`,
`github-change-source.spec.ts`) with injected `fetch`; no new Testcontainers suite needed (no new
persisted schema).
**Target Platform**: `apps/core-api`, read-only.
**Project Type**: Web service (monorepo `apps/` + `libs/`, existing structure) — this feature adds
one new adapter file + one new change-source implementation file to an existing package.
**Performance Goals**: Reuses #285/046's 60s per-tenant credential cache; a GitHub read has no
independent latency budget beyond "does not hold up an incident's watcher pass."
**Constraints**: Read-only by construction (no write-capable GitHub call anywhere in the adapter,
verified structurally); zero new timeline event types; zero migrations; zero new npm dependencies.
**Scale/Scope**: One new provider adapter + one new `ChangeSourceRead` implementation, both inside
`libs/integrations`; one new entry in the tenant-credential-resolver's source vocabulary
(`apps/core-api/src/signals/tenant-credential-resolver.ts`, extended by #285).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure. GitHub's own REST API is read directly
  (no SDK), following the exact `fetch`-based pattern `CoralogixIntegrationAdapter` already
  establishes in this codebase — evaluated and rejected: the official `@octokit/rest` SDK, because
  it would be the first SDK dependency among ten `fetch`-based adapters for what is two GET
  endpoints, adding a dependency to save writing two URLs.
- **II. Security & Multi-Tenant Isolation First** — PASS. Credential resolution reuses the existing
  per-tenant resolver verbatim (same cache key, same fail-closed outcomes); the GitHub token is
  stored via the existing `SecretsBackend`, never a plaintext column (FR-013); `verify()` proves
  authentication only, never authorization, matching `AwsIntegrationAdapter`'s established pattern.
- **III. Built for Scale & Statelessness** — PASS. No new state beyond the existing per-tenant
  connection config and the 60s resolver cache; each read is a stateless outbound HTTP call.
- **IV. Event-Sourced Truth & Immutable Auditability** — PASS. Reuses #285's unchanged
  `change.detected` event shape and provenance requirement; every appended event still names its
  source/query.
- **V. Human-in-the-Loop** — N/A. Read-only capability; no state-changing action exists in this
  adapter (FR-012, structurally asserted).
- **VI. Monorepo & Framework Discipline** — PASS. New files land inside the existing
  `libs/integrations` package; no new deployable service.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS. Unit tests with injected `fetch` cover
  verify()/deployment-preferred/workflow-fallback/rate-limit-degraded/no-write-path; no live GitHub
  credential is required for CI.

No deviations. Complexity Tracking table is empty.

## Project Structure

### Documentation (this feature)

```text
specs/078-github-change-source/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md         # Phase 1 output (/speckit-plan command)
├── contracts/            # Phase 1 output (/speckit-plan command)
│   └── github-change-source.md
└── tasks.md              # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
libs/integrations/src/
├── github-adapter.ts            # NEW — GitHubIntegrationAdapter (capabilities: ['change']),
│                                 #   configSchema: token (secret) + entityRepoMap (text/JSON),
│                                 #   verify() via GET /rate_limit (FR-003, FR-004)
├── github-change-source.ts      # NEW — GitHubChangeSource implements ChangeSourceRead (#285):
│                                 #   deployments-preferred, workflow-runs-fallback (FR-007, FR-008),
│                                 #   raw passthrough (FR-009), read-only by construction (FR-012)
└── index.ts                     # export the two new modules

apps/core-api/src/signals/
└── tenant-credential-resolver.ts  # add `github: 'github'` to the #285-extended source vocabulary
                                     # (FR-010) — no new resolution mechanism

tests/
├── libs/integrations/test/github-adapter.spec.ts          # verify() success/failure, capability
├── libs/integrations/test/github-change-source.spec.ts    # deployment-preferred, workflow fallback,
│                                                            # unmapped-entity not-connected, rate-limit
│                                                            # degraded, no-write structural check
└── (no new Testcontainers suite — no new persisted schema)
```

**Structure Decision**: No new app, no new lib, no migration. Both new files live in
`libs/integrations` alongside every other provider adapter (`aws-adapter.ts`,
`coralogix-adapter.ts`, …), following the exact one-file-per-provider convention already
established there. The one cross-cutting edit is the one line #285 already made central: adding
`github` to the shared source→integration vocabulary.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
