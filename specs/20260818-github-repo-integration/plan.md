# Implementation Plan: GitHub Source Control Integration

**Branch**: `20260818-github-repo-integration` | **Date**: 2026-08-18 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/20260818-github-repo-integration/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

**Revision note (2026-08-18, post-review)**: a senior review against the live source (not just the
plan's internal consistency) found seven must-fix corrections — the agent-access mechanism this
plan originally cited doesn't exist yet (`get_signal_catalog`/`query_signals` were design-doc
aspiration, not shipped code); the GitHub App credential model was described as a per-tenant secret
when it's actually one platform-level key; the webhook design assumed a per-tenant URL/secret when
a GitHub App has exactly one; the wrong `TriggerSource` vocabulary was targeted and the severity
resolver's per-source arm was missed; `similarity.ts` was cited as a dedup mechanism when it's a
ranking function; the finding event name (`finding.published`) doesn't exist and the real payload
schemas whitelist fields rather than accepting an open shape; and four hardcoded switches a new
signal source must be threaded through were unlisted. All are corrected below and across
`research.md`/`data-model.md`/`contracts/`/`spec.md` in the same pass — see `research.md`'s revision
note for the full account. Constitution v1.3.0 (see the constitution file) makes this kind of
source-verified review mandatory for every future plan before `/speckit.tasks`, precisely because
this pass caught real, load-bearing errors a purely-internal-consistency read would not have.

## Summary

Give the investigator agent read-only access to a tenant's GitHub source code during an incident,
so it can trace an alert (service name, stack trace, deploy marker) to the specific commit/PR/
file/line most likely responsible — not just infrastructure signals — and post that as a
distinctly-labeled, GitHub-linked finding on the shared timeline. As the first integration built
under the constitution's v1.2.0 "Integration requirements" policy, it also: opens an incident
directly from a critical GitHub signal (security alerts, failed deploy-critical workflows); is
discoverable by the agent purely dynamically (no GitHub-specific agent code — via one new, generic
tool this feature adds, not a pre-existing wire); and ships with docs-site coverage across three
required surfaces — a screenshotted setup guide, a "Triggering Integrations → GitHub" section, and
updates to the single shared "Integrations Architecture" page.

**Technical approach**: this is a new *provider*, not a new *pattern* — but "reuse" required more
verification than the first pass gave it credit for. Every piece slots into an existing Landfall
subsystem (`research.md` D1–D12): connection lifecycle through the existing `IntegrationAdapter`
framework (`libs/integrations`, `ConfigStore`), with credentials shaped correctly for how GitHub
Apps actually authenticate — **one platform-level App key, not a per-tenant secret** (research D2);
runtime code search/read/diff/blame/correlate through a new `github` `SourcePlugin` in
`@landfall/signals`, reached by the live diagnosis agent through its **existing**, already-generic
`query_metric` tool + `ctx.scope.capabilities` mechanism — **zero new tool, zero new capability
layer** (research D3/D10, D10 retracted its own original "build a new tool" proposal once the real
tool-dispatch code was read); service→repo mapping as additive `ConfigStore` config, edited only
through a merge-preserving update (research D11); code-location provenance as three explicit,
additive Zod-schema edits on the *actual* `agent.finding`/`edge.finding` payloads (research D5 — not
the free-riding field the first pass assumed); and incident-triggering through
the existing multi-source trigger pipeline as a new `github` entry on `TriggerSourceSchema` (the
vocabulary that actually types `incident.triggered`, not the other `TriggerSource` union — research
D8), behind a **single, platform-level** webhook (not a per-tenant one), deduplicated via an
explicit `externalRef` lookup (the mechanism PagerDuty/Opsgenie each already use, not
`similarity.ts`, which is a ranking aid). Read-only is enforced at the credential layer (the GitHub
App is granted no write permission) end to end, including the trigger path, not by agent convention
alone.

## Technical Context

**Language/Version**: TypeScript (NestJS backend, React frontend) — matches the rest of the
monorepo; no new language.
**Primary Dependencies**: A GitHub App auth + REST/GraphQL client family — `@octokit/app`,
`@octokit/auth-app` (JWT signing + installation-token exchange), `@octokit/rest`, `@octokit/graphql`
(needed specifically for `getBlame`, which has no REST endpoint) — not "one new dependency," a small
family, added to whichever `package.json` hosts `libs/signals`/`libs/integrations` (per-lib
placement, matching where `@datadog/datadog-api-client` already lives; root `package.json` carries
no `dependencies`). No Renovate/Dependabot config exists in this repo to auto-track the new family.
Reuses `@landfall/integrations`, `@landfall/signals`, `@landfall/persistence` (ConfigStore/RLS), the
existing `SecretsBackend` (AWS Secrets Manager — now also holding one platform-level App-key entry
and one platform-level webhook-secret entry, in addition to the per-tenant entries every other
provider adds), and `libs/triggers`/`apps/core-api/src/triggers` (webhook ingestion, signature
guards, entity/severity resolution, the `externalRef`-lookup dedup pattern) — no new infra
dependency.
**Storage**: **Revised during implementation (research D13) — one migration, not zero.** No new
table and no shape change to any existing table, but the webhook's `installation.id → tenant`
resolution needs a narrow `SECURITY DEFINER` Postgres function (`landfall_resolve_github_installation`),
mirroring migration `0006_app_role`'s existing `landfall_resolve_tenant_by_slug` exactly — the same
kind of pre-tenant, cross-tenant-boundary lookup, needed because (unlike PagerDuty/Opsgenie) a
GitHub App's webhook carries no per-tenant URL to resolve a tenant from first. Non-secret connection config (`orgLogin`,
`installationId`, `repoMappings`, the incident-trigger rule) lives in the existing
`integration_configs` table (feature 041, `ConfigStore`). **No per-tenant credential is stored at
all** (research D2) — the GitHub App private key and the webhook secret are each a single
platform-level `SecretsBackend` entry, not one per tenant. The finding's new `codeRef` field
requires three additive Zod-schema edits (`PostFindingInputSchema`, `AgentFindingPayloadSchema`,
`contributionEvent()`'s finding/note arms) — additive fields, still no migration, but not "free."
**Testing**: Existing per-package Jest suites (`libs/integrations`, `libs/signals`,
`apps/core-api`); Testcontainers integration suite for anything touching Postgres/RLS
(`test:integration`); the plugin's `invoke()` is tested the same way `datadog.plugin.ts`/
`cloudwatch.plugin.ts` are — against an injected/mocked HTTP client, never the real GitHub API in
CI. The webhook guard is tested against synthetic signed payloads (valid signature/bad
signature/unknown installation/`ping`), mirroring `pagerduty-signature.guard.spec.ts`'s pattern.
**Target Platform**: Same as every other feature here — NestJS services on Kubernetes/Fly.io/AWS,
React SPA (`apps/web`) for the admin connection UI, `apps/docs` for the setup guide.
**Project Type**: Web application (existing monorepo: `apps/core-api` backend + `apps/web` frontend
+ `apps/docs`, shared `libs/*`) — not a new project type.
**Performance Goals**: No new latency budget beyond what the existing signal-plugin path already
meets (SC-002/SC-005: a correlated-commits lookup surfaces within ~2 minutes of being asked, which
is dominated by GitHub API round-trips, not Landfall-side processing). No new SLO is introduced.
**Constraints**: Read-only end-to-end, enforced at the GitHub App permission grant, not only in
application code (research D6). Tenant isolation (Constitution Principle II) now rests on
`installationId` correctness rather than an independent per-tenant secret — see the Constitution
Check row below for how that's reasoned about rather than asserted away. One narrow migration
(research D13) rather than zero — a `SECURITY DEFINER` resolver function, not a schema change to
any existing table.
**Scale/Scope**: Bounded by a tenant's own GitHub org size; code search/history calls are scoped to
the connection's granted repos (never "search all of GitHub"), paginated per GitHub's own API
limits (research D12: an installation-wide ~5,000/hour cap and code search's separate, much
tighter ~30/minute cap, both surfaced distinctly to callers rather than folded into a generic
error) — no Landfall-side indexing or mirroring of repository content.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Buy/Adopt Over Build | The only "build" here is a thin adapter (`IntegrationAdapter`) + a thin plugin (`SourcePlugin`) around GitHub's own official `@octokit` SDK family — the proven, first-party client. No bespoke GitHub API client, no bespoke connector framework (research D1, D3, D4, D8 all reuse existing Landfall infrastructure — `IntegrationAdapter`, `ConfigStore`, `PluginRegistry`, `libs/triggers` — rather than inventing new ones). | **PASS** |
| II. Security & Multi-Tenant Isolation First | **Revised, not a rubber stamp**: this is the platform's first integration whose credential is platform-level rather than independently per-tenant (research D2) — the App private key can, in principle, mint a token for any installation, so the isolation boundary becomes "`installationId` is written only from a verified, state-checked GitHub install callback, never from client-supplied config" (`data-model.md` §1's validation rule), not "an independent secret nothing else can touch." This is named explicitly as a new isolation surface with a specific mitigation, not claimed as "zero new surface." Agent read access is gated by `offers(source)` — a source reaches `ctx.scope` only if the tenant has actually configured it, the same already-live gate every other source uses (research D10); read-only is enforced at the GitHub App's own permission grant (research D6), not application discipline alone; the webhook path adds its own isolation question (which tenant does a verified delivery belong to) resolved via `installationId` lookup with a uniform-401 refusal on no match (research D8(a)), matching the existing PagerDuty anti-enumeration invariant rather than introducing a new one. | **PASS, with a named new surface + mitigation — see Complexity Tracking** |
| III. Built for Scale & Statelessness From Day One | `SourcePlugin` is stateless/credential-proxied; the only in-memory state this feature adds is the installation-access-token cache (keyed by `installationId`, TTL bounded by GitHub's own ~1-hour token expiry) — the same shape as the existing per-instance credential cache (`TenantCredentialResolver`'s 60s TTL) already tolerates being instance-local and re-derivable, not authoritative. Multi-tenant boundary was already designed into `ConfigStore`/`PluginRegistry`; this feature adds a provider, not a new boundary shape. | **PASS** |
| IV. Event-Sourced Truth & Immutable Auditability | `codeRef` is appended as part of the existing immutable `agent.finding`/`edge.finding` event (corrected from a nonexistent `finding.published` — research D5) via three explicit, additive schema edits. Plugin invocations reaching GitHub through `SignalsService` or the widget-data proxy are audited (source/operation/params/tenant/actor/timestamp) — a claim now scoped correctly to those call sites rather than "every invocation," since direct-registry callers elsewhere in the codebase are confirmed to bypass audit today (research D3/data-model.md §6), and this feature commits to never adding such a bypass for `github`. Finding carries provenance (the commit SHA + permalink) by construction. | **PASS** |
| V. Human-in-the-Loop for State-Changing Actions | Read-only by design — no state-changing action to gate in the code-browsing path. The incident-triggering path DOES cause a real state change (opening an incident seeds a timeline, spins up a war room, and auto-starts the diagnosis agent) — the original "no state change occurs" framing overstated this. The correct justification: unattended incident creation from a verified external signal is established, precedented behavior this platform's *other* trigger sources already perform unattended (Datadog/PagerDuty/Opsgenie/CloudWatch) — GitHub is a new instance of an already-accepted pattern, not a new category of unattended action. A code-fix suggestion remains an explicit `propose_action`-shaped proposal (FR-009); nothing here executes against the repository. | **PASS** |
| VI. Monorepo & Framework Discipline (NestJS) | New adapter/plugin/controller code lives in the existing `libs/integrations`, `libs/signals`, and `apps/core-api/src/triggers` NestJS-discipline packages; the admin UI is a normal `apps/web` addition; the docs pages follow the existing `apps/docs` pattern. No new service, no new deployable. | **PASS** |
| VII. Spec-Driven, Test-Backed Delivery | This plan follows specify → plan → tasks → implement, now including a mandatory source-verified senior review before `/speckit.tasks` (constitution v1.3.0, adopted directly because of what this review pass found); `contracts/` are written before implementation; the plugin/adapter/webhook guard are unit-testable against injected HTTP clients and synthetic signed payloads the same way existing providers are (no live-API tests in CI). | **PASS** |
| Integration requirements (v1.2.0 addendum) | All four items hold as explicit FRs, corrected to name real mechanisms: (1) FR-016 — screenshotted `apps/docs` setup guide; (2) FR-021 — GitHub reaches the live diagnosis agent through the existing, already-generic `query_metric`/`ctx.scope.capabilities` mechanism, satisfied entirely by the Foundational-phase connection+plugin wiring (T007-T011) with no new tool needed (research D10, retracted from its own first draft once the real code was read); (3) FR-017–FR-020, FR-023–FR-025 — incident-triggering via the existing multi-source trigger pipeline with the corrected webhook/dedup/severity mechanisms, its own "Triggering Integrations → GitHub" docs section; (4) FR-022 — the single shared "Integrations Architecture" docs page is updated, not forked. None deferred. | **PASS** |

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
│   ├── github-signal-plugin.md
│   └── github-incident-trigger.md
└── tasks.md              # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

Existing monorepo (NestJS backend apps + React frontend apps + shared libs) — this feature adds
new files inside existing libs/apps; it introduces no new top-level project. Corrected/expanded
from the pre-review version to name every wiring point the review found missing.

```text
libs/integrations/src/
├── github-adapter.ts              # NEW — IntegrationAdapter for GitHub: configSchema is just
│                                   #   {orgLogin, installationId}, no secret field (research D2)
├── github-app-auth.ts              # NEW — the platform-level App-auth component (JWT sign, token
│                                   #   exchange + cache) injected into both the adapter and the
│                                   #   SourcePlugin — NOT owned by either (research D2)
└── types.ts                       # EDIT — add 'source-control' to the Capability union (additive)

libs/signals/src/plugins/github/
└── github.plugin.ts                # NEW — SourcePlugin: searchCode/getFileContents/listCommits/
                                     #   listPullRequests/getPullRequest/diffCommit/getBlame/
                                     #   correlateDeploy — surfaces rate-limit info in RawResult.error
                                     #   (research D12)

libs/signals/src/plugins/index.ts   # EDIT — export the new plugin (additive)
libs/signals/src/proxy/proxy.ts     # EDIT — SignalsProxyConfig + createPluginRegistry() need a
                                     #   'github' arm (research D3, review finding M2)

apps/core-api/src/signals/tenant-credential-resolver.ts
                                     # EDIT — SOURCE_TO_INTEGRATION, INTEGRATION_TO_SOURCE, and
                                     #   buildRegistry() each need a 'github' arm — the file's own
                                     #   comment calls this "the ONLY place the two vocabularies
                                     #   meet" (research D3, review finding M2). Without this,
                                     #   github is never offered to a tenant and widget-data reuse
                                     #   silently doesn't work.

libs/contracts/src/dto/agent.ts     # EDIT — add optional `codeRef` to PostFindingInputSchema and to
                                     #   AgentFindingPayloadSchema (research D5). NOT a new agent
                                     #   tool — research D10 (retracted) — the live diagnosis agent's
                                     #   existing query_metric tool already reaches `github`
                                     #   generically once T007-T011 land, no new tool schema needed.

libs/edge-consolidation/src/events.ts
                                     # EDIT — contributionEvent()'s 'finding'/'note' arms must pass
                                     #   body.codeRef through explicitly — they whitelist fields
                                     #   today and do not spread the caller's body (research D5)

apps/core-api/src/integrations/
├── integrations.service.ts         # EDIT — register GithubIntegrationAdapter; add 'github' to the
│                                    #   literal VERIFY_BEFORE_SAVE Set (research D1)
├── github-installation.controller.ts  # NEW — GitHub App install/callback endpoint: verifies the
│                                    #   `state` param, captures installationId (research D2)
└── integrations.controller.ts      # EDIT — add a merge-preserving PATCH for repoMappings +
                                     #   trigger-rule fields (research D11) — never a whole-config PUT

apps/core-api/src/triggers/
├── github-webhook.controller.ts        # NEW — POST /triggers/github (ONE route, no :slug — GitHub
│                                        #   Apps have one webhook URL platform-wide; contracts/
│                                        #   github-incident-trigger.md)
├── github-webhook-signature.guard.ts   # NEW — X-Hub-Signature-256 against the platform App
│                                        #   webhook secret; resolves tenant from installation.id
│                                        #   AFTER verifying; uniform 401 for bad-signature and
│                                        #   unknown-installation alike (mirrors
│                                        #   pagerduty-signature.guard.ts's anti-enumeration rule)
├── github-body-limit.ts                # NEW — mirrors pagerduty-body-limit.ts / opsgenie-body-limit.ts
└── normalize.ts                        # EDIT — github → NormalizedTrigger mapping, stamping
                                         #   externalRef:{system:'github', deliveryId, id} for dedup
                                         #   (research D8(c) — NOT a similarity.ts-based mechanism)

libs/contracts/src/trigger-events.ts   # EDIT — widen TriggerSourceSchema (the Zod enum that
                                        #   actually types incident.triggered) to include 'github' —
                                        #   this is the vocabulary that matters, NOT
                                        #   libs/triggers/src/types.ts's separate TriggerSource union
                                        #   (research D8(b), review finding M5)

apps/core-api/src/triggers/resolve.ts  # EDIT — add the 'github' severity-resolution arm to the
                                        #   per-source if-chain; the file's own comments flag a
                                        #   missing arm here as a repeat mistake (review finding M5)

apps/core-api/src/triggers/*-dedup-lookup (or wherever PagerDuty's externalRef JSONB lookup lives)
                                        # EDIT — reuse the same lookup for github's externalRef
                                        #   before creating an incident (research D8(c)) — exact
                                        #   call site confirmed at /speckit.tasks

apps/web/src/
├── features/settings/integrations/GitHubConnection.tsx   # NEW — admin connect/disconnect + repo-
│                                                           #   mapping + incident-trigger-rule UI;
│                                                           #   displays (never edits) the repo scope
│                                                           #   GitHub's own install UI granted
│                                                           #   (research D2's "Repo selection" note)
└── features/warroom/ ...                                 # EDIT — render a source-control finding
                                                            #   badge/link distinct from infra
                                                            #   findings (FR-015)

apps/docs/src/
├── pages/integrations/Github.tsx           # NEW — screenshotted connection setup guide (FR-016)
├── pages/triggering/Github.tsx             # NEW — "Triggering Integrations → GitHub" section (FR-020)
├── pages/architecture/Integrations.tsx     # NEW (first integration to need it) — the shared
│                                            #   "Integrations Architecture" page (FR-022, research D9)
└── nav.ts                                  # EDIT — register all three pages; widen BOTH
                                             #   `DocPage['section']` (today: 'Get started' |
                                             #   'Integrations' | 'Reference' | 'Legal') AND the
                                             #   separate `SECTIONS` render-order array (nav.ts:128,
                                             #   consumed by Layout.tsx's sidebar) to add 'Triggering
                                             #   integrations' and 'Architecture' — the union alone
                                             #   type-checks a page but does not render it in the
                                             #   sidebar without the SECTIONS addition too (research
                                             #   D8/D9, review finding W6)
```

**Structure Decision**: Existing monorepo web-application structure (`apps/core-api` NestJS backend
+ `apps/web` React SPA + `apps/docs`, shared `libs/*`). This feature is additive across a
well-precedented set of those existing packages — no new app, no new package, no new database
migration — but touches more individual wiring points than the pre-review version of this plan
acknowledged (the four `SourcePlugin`-registration switches, the trigger-vocabulary/severity/dedup
files, and the three finding-payload schemas). Each is now named explicitly above rather than
deferred to `/speckit-tasks` to discover.

## Complexity Tracking

> One row: the new platform-level, cross-tenant-shared GitHub App credential (research D2) is a
> genuine deviation from every other provider's independent-per-tenant-secret isolation shape, and
> the constitution requires deviations to be justified here rather than asserted away.

| Deviation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| One platform-level GitHub App private key, shared across every tenant's installation, instead of an independent per-tenant secret (research D2) | This is how GitHub Apps authenticate, structurally — an App is a single registered entity with one private key; installations are per-org pointers, not independent credentials. There is no GitHub-supported way to have "one App per tenant" without asking every customer to register and maintain their own GitHub App, which defeats the point of an App-based integration. | A fine-grained PAT entered per tenant (independent secret, matching every other provider's shape) was considered and rejected in research D2 primarily on least-privilege/rotation grounds — but it would also have avoided this specific deviation. Revisit only if a customer's security review specifically will not accept a shared-App model; the PAT fallback is already documented as a follow-up path for exactly that case. |
