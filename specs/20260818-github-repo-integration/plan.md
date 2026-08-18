# Implementation Plan: GitHub Source Control Integration

**Branch**: `20260818-github-repo-integration` | **Date**: 2026-08-18 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260818-github-repo-integration/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Give the investigator agent read-only access to a tenant's GitHub source code during an incident,
so it can trace an alert (service name, stack trace, deploy marker) to the specific commit/PR/
file/line most likely responsible — not just infrastructure signals — and post that as a
distinctly-labeled, GitHub-linked finding on the shared timeline. As the first integration built
under the constitution's v1.2.0 "Integration requirements" policy, it also: opens an incident
directly from a critical GitHub signal (security alerts, failed deploy-critical workflows); is
discoverable by the agent purely dynamically (no GitHub-specific agent code); and ships with
docs-site coverage across three required surfaces — a screenshotted setup guide, a "Triggering
Integrations → GitHub" section, and updates to the single shared "Integrations Architecture" page.

**Technical approach**: this is a new *provider*, not a new *pattern*. Every piece of it slots into
an existing Landfall subsystem (`research.md` D1–D9): connection lifecycle through the existing
`IntegrationAdapter` framework (`libs/integrations`, `ConfigStore` + `SecretsBackend`); org-scoped
authorization via a read-only GitHub App installation (not a personal token); runtime code
search/read/diff/blame/correlate through a new `github` `SourcePlugin` in `@landfall/signals`,
reached by the investigator agent through the **existing** `get_signal_catalog`/`query_signals` MCP
tools — no new tool names; service→repo mapping as additive `ConfigStore` config; code-location
provenance as one additive, optional field on the existing `finding.published` payload; a new
`source:read` capability, distinct from `signal:read`, gating the whole read surface; and
incident-triggering through the **existing** multi-source trigger pipeline (`libs/triggers`,
`apps/core-api/src/triggers`) as a new `github` `TriggerSource`, guarded by webhook signature
verification, reusing the existing severity/similarity/incident-creation logic unchanged. Read-only
is enforced at the credential layer (the GitHub App is granted no write permission) end to end,
including the trigger path (it only ever consumes pushed webhook data), not by agent convention
alone.

## Technical Context

**Language/Version**: TypeScript (NestJS backend, React frontend) — matches the rest of the
monorepo; no new language.
**Primary Dependencies**: GitHub's official REST/GraphQL clients (`@octokit/*` — the standard,
maintained SDK family; see Constitution Principle I buy-over-build note below) for the App
authentication flow and API calls; no other new runtime dependency. Reuses `@landfall/integrations`,
`@landfall/signals`, `@landfall/persistence` (ConfigStore/RLS), the existing `SecretsBackend` (AWS
Secrets Manager), and `libs/triggers`/`apps/core-api/src/triggers` (webhook ingestion, signature
guards, entity/severity/similarity resolution) — no new infra dependency.
**Storage**: No new table and no migration. Non-secret connection config + `repoMappings` live in
the existing `integration_configs` table (feature 041, `ConfigStore`); the installation credential
lives in the existing `SecretsBackend` (AWS Secrets Manager / LocalStack in dev). The finding's new
`codeRef` field is an additive JSON payload field on the existing append-only incident timeline —
no schema change.
**Testing**: Existing per-package Jest suites (`libs/integrations`, `libs/signals`,
`apps/core-api`); Testcontainers integration suite for anything touching Postgres/RLS
(`test:integration`); the plugin's `invoke()` is tested the same way `datadog.plugin.ts`/
`cloudwatch.plugin.ts` are — against an injected/mocked HTTP client, never the real GitHub API in
CI.
**Target Platform**: Same as every other feature here — NestJS services on Kubernetes/Fly.io/AWS,
React SPA (`apps/web`) for the admin connection UI, `apps/docs` for the setup guide.
**Project Type**: Web application (existing monorepo: `apps/core-api` backend + `apps/web` frontend
+ `apps/docs`, shared `libs/*`) — not a new project type.
**Performance Goals**: No new latency budget beyond what the existing signal-plugin path already
meets (SC-002/SC-005: a correlated-commits lookup surfaces within ~2 minutes of being asked, which
is dominated by GitHub API round-trips, not Landfall-side processing). No new SLO is introduced.
**Constraints**: Read-only end-to-end, enforced at the GitHub App permission grant, not only in
application code (research D6). Per-tenant credential isolation (Constitution Principle II) — a
`github` connection and its installation token must never be reachable outside the owning tenant's
RLS boundary. Zero migrations (constraint carried over from this repo's recent delivery norm, e.g.
the currently-active war-room-fixes plan: "zero migrations, additive event types").
**Scale/Scope**: Bounded by a tenant's own GitHub org size; code search/history calls are scoped to
the connection's granted repos (never "search all of GitHub"), paginated per GitHub's own API
limits — no Landfall-side indexing or mirroring of repository content.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Buy/Adopt Over Build | The only "build" here is a thin adapter (`IntegrationAdapter`) + a thin plugin (`SourcePlugin`) around GitHub's own official `@octokit` SDK — the proven, first-party client library. No bespoke GitHub API client, no bespoke connector framework (research D1–D3 all reuse existing Landfall infrastructure rather than inventing new). | **PASS** |
| II. Security & Multi-Tenant Isolation First | Connection + installation credential scoped per tenant via the existing RLS-protected `ConfigStore`/`SecretsBackend` boundary (same isolation guarantee every other provider already has, zero new isolation surface). New `source:read` capability is default-deny. Read-only enforced at the GitHub App permission grant itself (research D6), not application discipline alone. | **PASS** |
| III. Built for Scale & Statelessness From Day One | `SourcePlugin` is already stateless/credential-proxied; adding `github` adds no server-side session state. Multi-tenant boundary was already designed into `ConfigStore`/`PluginRegistry`; this feature adds a provider, not a new boundary. | **PASS** |
| IV. Event-Sourced Truth & Immutable Auditability | `codeRef` is appended as part of the existing immutable `finding.published` event — no out-of-band mutable record. Every plugin invocation is already audited (source/operation/params/tenant/actor/timestamp); `github` invocations get that for free (data-model.md §6). Finding carries provenance (the commit SHA + permalink) by construction. | **PASS** |
| V. Human-in-the-Loop for State-Changing Actions | This feature is read-only by design — there is no state-changing action to gate, including the incident-triggering path (it only ever *creates a read-only record of an alert*, the same class of action every other trigger source already performs unattended today). A code-fix suggestion is explicitly a `propose_action`-shaped proposal (FR-009); nothing here executes against the repository, so the approval gate isn't stretched to cover a new write, it simply isn't needed because no write path exists. | **PASS** |
| VI. Monorepo & Framework Discipline (NestJS) | New adapter/plugin/controller code lives in the existing `libs/integrations`, `libs/signals`, and `apps/core-api/src/triggers` NestJS-discipline packages; the admin UI is a normal `apps/web` addition; the docs pages follow the existing `apps/docs` pattern. No new service, no new deployable. | **PASS** |
| VII. Spec-Driven, Test-Backed Delivery | This plan follows specify → plan → tasks → implement; `contracts/` are written before implementation; the plugin/adapter/webhook guard are unit-testable against injected HTTP clients and synthetic signed payloads the same way existing providers are (no live-API tests in CI). | **PASS** |
| Integration requirements (v1.2.0 addendum, supersedes the v1.1.0 docs-only bullet) | All four items hold as explicit FRs: (1) FR-016 — screenshotted `apps/docs` setup guide; (2) FR-021 — GitHub reaches the agent purely through the existing dynamic `get_signal_catalog`/`query_signals` discovery, zero GitHub-specific agent code; (3) FR-017–FR-020 — incident-triggering via the existing multi-source trigger pipeline, its own "Triggering Integrations → GitHub" docs section; (4) FR-022 — the single shared "Integrations Architecture" docs page is updated, not forked. None deferred. | **PASS** |

No violations — **Complexity Tracking is not needed** for this feature.

## Project Structure

### Documentation (this feature)

```text
specs/20260818-github-repo-integration/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md         # Phase 1 output (/speckit-plan command)
├── quickstart.md         # Phase 1 output (/speckit-plan command)
├── contracts/            # Phase 1 output (/speckit-plan command)
│   ├── github-connection-lifecycle.md
│   └── github-signal-plugin.md
└── tasks.md              # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

Existing monorepo (NestJS backend apps + React frontend apps + shared libs) — this feature adds
new files inside existing libs/apps; it introduces no new top-level project.

```text
libs/integrations/src/
├── github-adapter.ts              # NEW — IntegrationAdapter for GitHub (connection lifecycle, verify())
└── types.ts                       # EDIT — add 'source-control' to the Capability union (additive)

libs/signals/src/plugins/github/
└── github.plugin.ts                # NEW — SourcePlugin: searchCode/getFileContents/listCommits/
                                     #   listPullRequests/getPullRequest/diffCommit/getBlame/correlateDeploy

libs/signals/src/plugins/index.ts   # EDIT — export the new plugin (additive, mirrors datadog/cloudwatch/coralogix)

apps/core-api/src/integrations/
├── integrations.service.ts         # EDIT — register GithubIntegrationAdapter alongside existing adapters
├── github-installation.controller.ts  # NEW — GitHub App install/callback endpoints (installationId capture)
└── integrations.controller.ts      # EDIT — connection CRUD already generic; repoMappings + trigger-rule sub-resources

apps/core-api/src/triggers/
├── github-webhook.controller.ts        # NEW — POST /o/{slug}/triggers/github (contracts/github-incident-trigger.md)
├── github-webhook-signature.guard.ts   # NEW — X-Hub-Signature-256 verification, mirrors pagerduty-signature.guard.ts
├── github-body-limit.ts                # NEW — mirrors pagerduty-body-limit.ts / opsgenie-body-limit.ts
└── normalize.ts                        # EDIT — add the github → CanonicalTrigger mapping (data-model.md §8)

libs/triggers/src/types.ts          # EDIT — widen TriggerSource to include 'github' (additive union, precedent: pagerduty)

apps/core-api/src/incidents/ (or wherever finding.published is appended — confirmed at /speckit-tasks)
└── ... EDIT — accept/validate the optional `codeRef` field on a posted finding (additive, no schema break)

libs/mcp-gateway/ or the edge-bridge session/capability grant
└── ... EDIT — add 'source:read' as an issuable capability alongside 'signal:read' (data-model.md
      "Capability model addition")

apps/web/src/
├── features/settings/integrations/GitHubConnection.tsx   # NEW — admin connect/disconnect + repo-mapping +
│                                                           #   incident-trigger-rule UI
└── features/warroom/ ...                                 # EDIT — render a source-control finding badge/link
                                                            #   distinct from infra findings (FR-015)

apps/docs/src/
├── pages/integrations/Github.tsx           # NEW — screenshotted connection setup guide (FR-016)
├── pages/triggering/Github.tsx             # NEW — "Triggering Integrations → GitHub" section (FR-020)
├── pages/architecture/Integrations.tsx     # NEW (first integration to need it) — the shared
│                                            #   "Integrations Architecture" page (FR-022, research D9)
└── nav.ts                                  # EDIT — register all three pages; widen `DocPage['section']`
                                             #   (today: 'Get started' | 'Integrations' | 'Reference' |
                                             #   'Legal') to add 'Triggering integrations' and
                                             #   'Architecture' — additive, same pattern as widening
                                             #   TriggerSource/Capability elsewhere in this plan
```

**Structure Decision**: Existing monorepo web-application structure (`apps/core-api` NestJS backend
+ `apps/web` React SPA + `apps/docs`, shared `libs/*`). This feature is additive across a small,
well-precedented set of those existing packages — no new app, no new package, no new database
migration. The exact backend location for validating/persisting a finding's `codeRef` field is
confirmed during `/speckit-tasks` against the current finding-append code path (not yet pinned down
in this plan since it doesn't change the plan's structure or Constitution Check either way).

## Complexity Tracking

*Not applicable — no Constitution Check violations to justify.*
