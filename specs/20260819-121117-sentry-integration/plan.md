# Implementation Plan: Sentry Integration

**Branch**: `20260819-121117-sentry-integration` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260819-121117-sentry-integration/spec.md`

**Note**: This template is filled in by the `/speckit-plan` command. See `.specify/templates/plan-template.md` for the execution workflow.

## Summary

Add Sentry as a fourth telemetry/trigger/read source, structurally mirroring the existing Datadog →
CloudWatch → Coralogix precedent exactly: a bearer-token `IntegrationAdapter` with a real verify
call (`libs/integrations/src/sentry-adapter.ts`), a fourth structural discriminator + normalizer
branch on the existing shared `POST /triggers` ingest path (`normalize.ts`'s `isSentryWebhook` +
`normalizeSentry`, checked last per that file's own ordering contract), and a raw-passthrough
`SourcePlugin` (`libs/signals/src/plugins/sentry/sentry.plugin.ts`) reaching the investigator agent
through the existing dynamic signal-catalog mechanism with zero agent-side code changes (verified
directly against `tools.mjs`/`guards.mjs`, not assumed). No new controller, guard, module, or
database migration — every wiring point is an edit to an existing, already-generic seam. Two Phase 0
research findings materially shape this plan and are treated as first-class decisions rather than
footnotes: (1) `apps/core-api/src/triggers/resolve.ts` needs its own `sentry` severity arm or a
Sentry-sourced incident is silently mis-attributed `basis: "cloudwatch state=ALARM"` — a class of bug
this file's own comments record as real and already caught four times; (2) Sentry's current,
documented issue-alert webhook carries the affected project as a bare numeric id, not a slug, which
required amending spec FR-007 during this planning pass (see spec.md's "Amended during planning
research" notes) rather than silently shipping a design that could never produce the slug-based
entity hint the spec originally promised.

## Technical Context

**Language/Version**: TypeScript (NestJS backend, React frontend, Vite docs site) — matches the rest
of the monorepo; no new language.
**Primary Dependencies**: None new. Plain `fetch` (this repo's established plugin/adapter pattern for
a bearer-token REST API — Coralogix and GitHub's plugins both already do this; no vendor SDK, per
Decision 6's alternatives). Reuses `@landfall/integrations` (`IntegrationAdapter`, `ConfigStore`,
`partitionSecrets`), `@landfall/signals` (`SourcePlugin`, `PluginRegistry`, `createPluginRegistry`),
`@landfall/contracts` (`TriggerSourceSchema`), `@landfall/triggers` (severity-table convention), and
`apps/core-api/src/triggers` (the shared `POST /triggers` ingest path, `IngestTokenGuard`,
`resolveSeverity`, `resolveEntity`) — no new infra dependency.
**Storage**: **Zero migrations** (research.md Decision 9, fully verified against the live Prisma
schema). `IntegrationConfig` (`libs/persistence/prisma/schema.prisma:832`) is already
provider-agnostic (`nonSecrets Json`, `secretKeys String[]`, `secretRef`); Sentry's four connection
fields (`authToken` secret; `orgSlug`, `projectSlug`, `apiBase` non-secret) fit it exactly as-is, the
same way Coralogix's three fields do today.
**Testing**: Existing per-package Jest suites (`libs/integrations`, `libs/signals`, `libs/triggers`,
`apps/core-api`) — three new spec files, each mirroring an established pattern exactly (research.md
Decision 10): `libs/integrations/test/sentry-adapter.spec.ts` (mirrors
`coralogix-adapter.spec.ts`, injected-fetch); `libs/signals/test/sentry.plugin.spec.ts` (mirrors
`github.plugin.spec.ts`, injected-fetch, captured-URL assertions); `apps/core-api/src/triggers/normalize-sentry.spec.ts`
(mirrors `normalize-coralogix.spec.ts` — mapping, discriminator-narrowness, "existing branches
unchanged" regression, and a severity-provenance assertion that specifically catches the
`resolve.ts` omission class of bug). No jsdom, no Testcontainers, no live Sentry account — identical
posture to every existing provider.
**Target Platform**: Same as every other feature here — NestJS services on Kubernetes/Fly.io/AWS,
React SPA (`apps/web`, unchanged — see below) for the admin connection UI, `apps/docs` for the setup
+ triggering guides.
**Project Type**: Web application (existing monorepo: `apps/core-api` backend + `apps/web` frontend +
`apps/docs`, shared `libs/*`) — not a new project type.
**Performance Goals**: No new latency budget. Verify is one synchronous HTTP call (SC-001's "under 2
minutes" is dominated by a human filling in three fields, not the call itself); trigger ingest stays
within the same request/response cycle every other automated source uses (SC-003); read-plugin calls
are two plain `GET`s, bounded by Sentry's own API latency and rate limits, no Landfall-side
aggregation.
**Constraints**: Read-only end-to-end — only `GET`s appear in `sentry.plugin.ts`'s `dispatch()`
(FR-011). Entity resolution cannot fabricate a slug from a numeric id (spec's amended FR-007 /
Edge Cases). Trigger recognition must not alter existing Datadog/CloudWatch/Coralogix behavior —
enforced by discriminator ordering (`normalize.ts`'s existing "ORDER IS PART OF THE CONTRACT" rule)
and a regression test asserting the three pre-existing sources are unchanged (SC-002).
**Scale/Scope**: Bounded by a connected org's own Sentry organization/project(s); no Landfall-side
indexing or mirroring of Sentry data — every read is a live pass-through call, matching every
existing plugin.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Buy/Adopt Over Build | The only "build" here is a thin `IntegrationAdapter` + a thin `SourcePlugin` around two plain Sentry REST `GET`s — no vendor SDK, no bespoke connector framework. Every reused seam (`IntegrationAdapter`, `ConfigStore`, `PluginRegistry`, `libs/triggers`, `POST /triggers`) already exists; this feature adds a fourth instance of an already-adopted pattern, not new infrastructure. | **PASS** |
| II. Security & Multi-Tenant Isolation First | Credential is a per-tenant bearer token, stored via the existing `partitionSecrets`/secrets-manager path (research.md Decision 1/9) — no new isolation surface, unlike GitHub's platform-level App key. Tenant safety is inherited unchanged from `TenantCredentialResolver`'s existing properties: RLS-scoped `ConfigStore` reads, a tenant-id-embedded secret name, and a per-`(tenantId, integrationId, connectionId)` cache key (research.md Decision 7). The trigger path authenticates via the existing per-tenant ingest token (`IngestTokenGuard`), independent of adapter connection state, exactly as spec Clarification #2 records. Agent read access is gated by the existing `offers(source)`/`ctx.scope.capabilities` mechanism — a source reaches the agent only if the tenant actually configured it (research.md Decision 8). | **PASS** |
| III. Built for Scale & Statelessness From Day One | `SentryPlugin` is stateless/credential-proxied, constructed fresh per resolution inside the existing 60s-TTL `TenantCredentialResolver` cache — the same shape every other plugin already uses. No new in-memory state, no new boundary shape. | **PASS** |
| IV. Event-Sourced Truth & Immutable Auditability | `normalizeSentry`'s output flows through the same `TriggersService.ingestAutomated` → `incident.triggered` path every automated source uses; `rawPayload` preserves full provenance. **The severity-provenance arm (research.md Decision 5) is what keeps this true**: without a `sentry` arm in `resolve.ts`, a Sentry incident's `severityBasis` would falsely read `"cloudwatch state=ALARM"` — this plan treats that arm as mandatory, not optional, precisely because Constitution IV forbids an unsourced/mis-sourced timeline fact. | **PASS** |
| V. Human-in-the-Loop for State-Changing Actions | Read-only end-to-end (`SentryPlugin` performs only `GET`s). The incident-triggering path is, as with every existing automated source (Datadog/CloudWatch/Coralogix/PagerDuty/Opsgenie/GitHub), unattended incident creation from a verified external signal — an already-established, already-accepted pattern this feature adds a fifth instance of, not a new category of unattended action. | **PASS** |
| VI. Monorepo & Framework Discipline (NestJS) | New adapter/plugin/normalizer code lives entirely inside the existing `libs/integrations`, `libs/signals`, `libs/triggers`, and `apps/core-api/src/triggers`/`src/signals`/`src/integrations` NestJS-discipline packages; docs pages follow the existing `apps/docs` pattern. No new service, no new deployable, no frontend code (confirmed: `ProviderDetail.tsx` and `integrationGroups.ts` both already handle a new `telemetry`-capability provider generically). | **PASS** |
| VII. Spec-Driven, Test-Backed Delivery | specify → clarify → plan (Phase 0 research dispatched to a more capable model per the binding v1.3.0 process, not self-authored) → mandatory senior design review → tasks → analyze → implement. Every new file mirrors an existing, already-tested pattern (research.md Decision 10) rather than inventing test infrastructure. | **PASS** |
| Integration requirements (v1.2.0 addendum) | All four hold as explicit FRs: (1) FR-014 — screenshotted (placeholder-figure, precedented convention — research.md Decision 11) `apps/docs` setup guide; (2) FR-012/FR-013 — Sentry reaches the live diagnosis agent through the existing, already-generic dynamic signal-catalog mechanism, verified with zero agent-side code change required (research.md Decision 8, read directly against `tools.mjs`/`guards.mjs`/`opening-context.ts`, not assumed from a sibling spec); (3) FR-005–FR-008 — incident-triggering via the existing shared `POST /triggers` multi-source pipeline, its own "Triggering Integrations → Sentry" docs page (FR-015); (4) FR-016 — the single shared "Integrations Architecture" docs page is updated (one new table row + one lead-sentence mention), not forked. None deferred. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/20260819-121117-sentry-integration/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command) — 12 decisions + full wiring index
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/            # Phase 1 output (/speckit-plan command)
│   ├── sentry-connection-lifecycle.md
│   ├── sentry-signal-plugin.md
│   └── sentry-incident-trigger.md
└── tasks.md              # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

Existing monorepo (NestJS backend apps + React frontend apps + shared libs) — this feature adds new
files inside existing libs/apps; it introduces no new top-level project, no new frontend code, and no
database migration. Every path below and every line-range citation was confirmed against live source
in `research.md`; this is the complete wiring-point list (research.md's own "Summary" table),
reproduced here as the authoritative structure for `/speckit-tasks`.

```text
libs/integrations/src/
├── sentry-adapter.ts               # NEW — IntegrationAdapter for Sentry: id/name/capabilities
│                                    #   (['telemetry'] — no Capability union widening needed,
│                                    #   'telemetry' already exists), docsPath, configSchema
│                                    #   (authToken:secret, orgSlug:text, projectSlug:text?,
│                                    #   apiBase:url?), verify() against GET
│                                    #   /api/0/organizations/{org}/ — modelled on
│                                    #   coralogix-adapter.ts, not datadog-adapter.ts (research D1)
└── index.ts                         # EDIT — export * from './sentry-adapter' (additive)

libs/signals/src/plugins/sentry/
└── sentry.plugin.ts                 # NEW — SourcePlugin: listIssues (project-scoped issues,
                                      #   deprecated-but-matches-spec-wording — research D6/12.5,
                                      #   recorded as a deliberate choice) + listIssueEvents
                                      #   (org-scoped, the current documented path). Raw passthrough;
                                      #   only GET verbs in dispatch() (FR-011).

libs/signals/src/plugins/index.ts    # EDIT — export SentryPlugin/SentryPluginConfig (additive)
libs/signals/src/proxy/proxy.ts      # EDIT — SignalsProxyConfig gets `sentry?: SentryPluginConfig`;
                                      #   createPluginRegistry() gets `if (config.sentry) register(...)`
                                      #   (research D7) — the `if (config.X)` guard is what makes the
                                      #   source optional/never-offered-when-unconfigured (FR-013)

apps/core-api/src/signals/tenant-credential-resolver.ts
                                      # EDIT — three edits, all in "the ONLY place the two
                                      #   vocabularies meet" (the file's own words): (a)
                                      #   `sentry: 'sentry'` in SOURCE_TO_INTEGRATION; (b) new
                                      #   `sentryApiBase()` helper (override-wins, trailing-slash
                                      #   strip), mirroring datadogApiBase/coralogixApiBase; (c) a
                                      #   `source === 'sentry'` arm in buildRegistry() reading
                                      #   authToken/orgSlug/projectSlug from the merged
                                      #   nonSecrets+secrets config (research D7)

libs/contracts/src/trigger-events.ts # EDIT — add 'sentry' to TriggerSourceSchema (the z.enum that
                                      #   actually types incident.triggered — confirmed via
                                      #   triggers.types.ts:12), additive, with a doc comment in the
                                      #   same voice as the 'coralogix'/'github' entries (research D3)

libs/triggers/src/sentry.ts          # NEW — sentrySeverity(): pure, fixture-testable Sentry
                                      #   level→SEV mapping table (fatal→SEV-1, error→SEV-2,
                                      #   warning/info/debug/unknown→SEV-3 floor), mirroring
                                      #   githubSeverity/coralogixSeverity exactly (research D5)
libs/triggers/src/index.ts           # EDIT — export * from './sentry' (additive)

apps/core-api/src/triggers/
├── normalize.ts                     # EDIT — three changes: (a) extend the "ORDER IS PART OF THE
│                                     #   CONTRACT" doc block; (b) insert `isSentryWebhook(body)` →
│                                     #   `normalizeSentry(body)` as the FOURTH branch in
│                                     #   normalizeAutomated, checked LAST (after Coralogix, before
│                                     #   the 422 throw — update its message); (c) a new
│                                     #   `// --- Sentry ---` section: isSentryWebhook (accepts BOTH
│                                     #   the current Integration-Platform shape — data.event.event_id
│                                     #   + issue_id/issue_url — and the legacy WebHooks shape —
│                                     #   top-level event.event_id + project_slug — research D4) and
│                                     #   normalizeSentry (title/occurredAt/entityHints/severityHints/
│                                     #   rawSummary/rawPayload, reusing the file's own existing
│                                     #   toIsoInstant/fromEpoch for Sentry's float-epoch-seconds
│                                     #   timestamp — zero refactor, research D4)
└── resolve.ts                       # EDIT — a `trigger.source === 'sentry'` arm in resolveSeverity,
                                      #   inserted after the `github` arm and before `datadog`,
                                      #   delegating to sentrySeverity(). **Highest-risk omission in
                                      #   this feature** (research D5) — without it, a Sentry
                                      #   incident silently inherits the CloudWatch default's false
                                      #   `basis: "cloudwatch state=ALARM"` provenance string, a bug
                                      #   class this file's own comments record as real and already
                                      #   caught four times (edge-investigation, opsgenie, coralogix,
                                      #   github).

apps/core-api/src/integrations/integrations.service.ts
                                      # EDIT — three edits: (a) import SentryIntegrationAdapter;
                                      #   (b) `.register(new SentryIntegrationAdapter())` in the
                                      #   constructor chain, alongside Datadog/Coralogix (NOT the
                                      #   DI-injected AWS/GitHub group — Sentry needs no shared
                                      #   state, research D2); (c) add 'sentry' to the
                                      #   VERIFY_BEFORE_SAVE set — **load-bearing for FR-002/FR-003**
                                      #   ("never partially saved"), easy to miss because it is a
                                      #   separate line from registration (research D2)

apps/docs/src/
├── pages/integrations/Sentry.tsx    # NEW — screenshotted (placeholder-figure convention, research
│                                     #   D11) setup guide (FR-014): auth token creation, org/project
│                                     #   slug fields, self-hosted apiBase override, verify-before-save
│                                     #   behavior, a "Triggering Landfall from Sentry" subsection
│                                     #   heading that links to the page below
├── pages/triggering/Sentry.tsx      # NEW — "Triggering Integrations → Sentry" page (FR-015):
│                                     #   minting the ingest token, the exact webhook body Sentry
│                                     #   sends, a field-mapping table, curl examples, a
│                                     #   troubleshooting table (401/422/no-service-attached), and the
│                                     #   Sentry-Hook-Signature-vs-legacy-plugin diagnostic note
│                                     #   (research D12.6)
├── pages/architecture/Integrations.tsx
│                                     # EDIT — update the SHARED page (FR-016), do not fork it: one
│                                     #   new summary-table row (Sentry / per-tenant auth token / Yes
│                                     #   / Yes — issue-alert webhook) after the GitHub row, one
│                                     #   lead-sentence mention, and one clause noting Sentry rides
│                                     #   the ingest-token path (not the signature-verified family)
│                                     #   so the page's existing description stays accurate
├── nav.ts                           # EDIT — two PAGES entries ('/integrations/sentry',
│                                     #   '/triggering/sentry'); no SECTIONS change, both sections
│                                     #   already exist
├── App.tsx                          # EDIT — two imports + two ROUTES entries, keys matching nav.ts
│                                     #   exactly (the file's own header comment requires this)
└── pages/DocsIndex.tsx              # EDIT — two doc-card entries mirroring the GitHub cards

libs/integrations/test/sentry-adapter.spec.ts        # NEW — mirrors coralogix-adapter.spec.ts
libs/signals/test/sentry.plugin.spec.ts              # NEW — mirrors github.plugin.spec.ts
apps/core-api/src/triggers/normalize-sentry.spec.ts  # NEW — mirrors normalize-coralogix.spec.ts,
                                                       #   plus a severity-provenance assertion
                                                       #   (`expect(basis).toMatch(/^sentry /)`,
                                                       #   `.not.toContain('cloudwatch')`) that is
                                                       #   the actual regression test for the
                                                       #   resolve.ts arm above
libs/triggers/test/sentry.spec.ts (recommended)       # NEW — direct sentrySeverity() table test
                                                       #   (githubSeverity has no direct-test
                                                       #   precedent — only asserted via
                                                       #   normalize-github.spec.ts — but a direct
                                                       #   test is cheap and strictly better)
```

**Explicitly NOT changed** (research.md, fully verified, each with its reason — repeated here so
`/speckit-tasks` does not "discover" a false wiring point): `libs/integrations/src/types.ts`
(`'telemetry'` capability already exists) · `apps/core-api/src/triggers/triggers.controller.ts` /
`ingest-token.guard.ts` / `triggers.module.ts` / `main.ts` (Sentry adds no route, guard, or
body-parser — it rides the existing shared `POST /triggers` unchanged) ·
`libs/triggers/src/types.ts`'s `TRIGGER_SOURCES` (a separate, session-authenticated preview
vocabulary — GitHub precedent of leaving it alone) · `IncidentTriggeredPayloadSchema.ingest` (Sentry's
ingest kind is the already-existing `'token'`) · `apps/core-api/src/signals/tenant-plugin-registry.ts`
· `apps/core-api/src/diagnosis/opening-context.ts` · anything under `libs/diagnosis-agent/**` (Decision
8's zero-agent-side-change finding) · anything under `apps/web/**` (Decision 9's generic-frontend
finding) · `libs/persistence/prisma/schema.prisma` (no migration).

**Structure Decision**: Existing monorepo web-application structure (`apps/core-api` NestJS backend +
`apps/web` React SPA, unmodified + `apps/docs`, shared `libs/*`). This feature is purely additive
across a well-precedented set of existing packages — no new app, no new package, no new database
migration, no new frontend code. It touches materially fewer files than the GitHub integration did
(no platform-level credential, no dedicated webhook controller/guard, no repo-mapping UI) precisely
because Sentry's credential shape (a plain per-tenant bearer token) and trigger shape (the existing
shared, token-authenticated ingest path) are the *simpler*, already-thrice-precedented case this
codebase's adapter/trigger/plugin seam was built for.

## Complexity Tracking

> Fill ONLY if Constitution Check has violations that must be justified

No violations. Every Constitution Check row is a plain PASS with no named new surface (contrast the
GitHub feature's Principle II row, which had to name and justify a genuinely new platform-level
credential surface — Sentry introduces nothing structurally new, only a fourth instance of an
already-accepted shape). This table is intentionally empty.

## Decisions carried from Phase 0 research requiring explicit sign-off before `/speckit-tasks`

research.md's "Open items for `plan.md` to resolve explicitly" section listed five items. Resolved
here, each also reflected back into `spec.md`:

1. **`service:` entity hint vs. the numeric `data.event.project`** — **Resolved: accept both webhook
   shapes; degrade gracefully.** `isSentryWebhook`/`normalizeSentry` accept the current
   Integration-Platform shape (numeric project id) and the legacy WebHooks shape (project slug);
   the entity hint uses the slug when present and falls back to a non-resolving, provenance-only hint
   otherwise — never a fabricated `service:<number>`. Spec FR-007 and its Edge Cases were amended to
   state this explicitly rather than promising an unconditional slug.
2. **Project-scoped vs. organization-scoped issues endpoint** — **Resolved: use the project-scoped
   endpoint** (`GET /api/0/projects/{org}/{project}/issues/`), accepting Sentry's documented
   deprecation notice as a known, recorded forward-migration item (spec Assumptions), because it
   matches this spec's literal "list issues for a project" wording and the connection's per-project
   scoping without an extra numeric-id-resolution round trip. `listIssueEvents` uses the
   organization-scoped path, which is the current (non-deprecated) documented path for that
   operation.
3. **One-page vs. two-page docs split for triggering** — **Resolved: two pages**, following the
   GitHub precedent exactly (`pages/integrations/Sentry.tsx` ↔ `pages/triggering/Sentry.tsx`,
   cross-linked), because `nav.ts` already has a real `'Triggering integrations'` top-level section
   this satisfies directly, and a single combined page would break that established section model.
4. **`rawPayload` retains full Sentry event data (possible PII)** — **Resolved: do not redact.**
   Recorded explicitly (spec Assumptions) as a deliberate choice: unlike GitHub secret-scanning
   payloads (where the location of a leaked secret is itself sensitive), a Sentry error's detail *is*
   the incident's investigative content, and every existing automated trigger source in this codebase
   already retains its raw payload unredacted. The docs guide's field-mapping table notes this so an
   org can weigh it before wiring the webhook.
5. **Sentry deliberately NOT added to `SINGLE_CONNECTION_PROVIDERS`** — **Resolved: leave it out**,
   matching this codebase's actual default (multi-connection-capable) rather than the spec's original
   "one per org" wording, which described Datadog's deliberately-narrower special case, not the
   platform norm. Spec's Key Entities section was amended to state this correctly.
