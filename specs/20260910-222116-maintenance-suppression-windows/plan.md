# Implementation Plan: Maintenance / Suppression Windows Per Organization

**Branch**: `201-maintenance-windows` | **Date**: 2026-09-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260910-222116-maintenance-suppression-windows/spec.md`

## Summary

An organization admin declares one or more maintenance windows (a one-off UTC span, or a
recurring day-of-week + UTC time-of-day range) scoped to a trigger source and/or a
service/entity identifier. While a window is active and its scope matches, the shared
incident-creation core (`TriggersService.ingest()`) refuses to open a new incident for a trigger
explicitly marked `suppressible` — an axis this feature introduces, threaded explicitly by each
caller, and deliberately NOT derived from `IngestPath` (a credential axis, not a human/automated
one — the mandatory senior design review's M1 finding; see research.md R2) — and instead writes a
durable, admin-queryable suppression record plus a standard audit entry. The self-monitoring
incident-creation path (`SelfMonService`, which never goes through `TriggersService` at all) gets
the identical check wired in separately (M3; research.md R2b). An already-open incident keeps
receiving repeat/recovery follow-ups regardless of an active window — windows govern only whether
a *new* incident opens. A small admin-gated CRUD surface manages windows; a lightweight read
endpoint reports which windows are currently active, consumed by the org dashboard's incidents tab
(the same tab that lists incidents) to render a "suppression active" banner naming what is
covered, refreshed on a short poll so it needs no manual reload (FR-010).

This is the second and final half of Epic #201 ("Noise control"); the first half (fingerprint
dedup / re-fire attach) already shipped as `specs/20260904-090804-alert-dedup-recovery/` (PR
#2168). Nothing here touches that mechanism — they compose (a suppressed trigger during a window
is simply never evaluated for dedup, since it never reaches `ingest()`'s incident-creation path)
but neither depends on the other's implementation.

## Technical Context

**Language/Version**: TypeScript 5.9 (NestJS 11, same as the rest of `apps/core-api`)
**Primary Dependencies**: `@nestjs/common`, `@landfall/persistence` (Prisma 6.19, RLS-enforced
Postgres), `@landfall/auth` (`PoliciesGuard`/`RequirePermission`, OpenFGA-backed), `@landfall/observability`
(`AuditService`), `@landfall/contracts` (shared zod schemas/types), React 18 + the existing
`apps/web` API client layer for the two small UI additions.
**Storage**: PostgreSQL — two new tenant-scoped tables (`maintenance_windows`,
`suppressed_triggers`), RLS-enforced exactly like every other tenant table in this schema.
**Testing**: Jest unit tests (window-active/scope-match evaluator, pure and time-injectable);
Nest `@nestjs/testing` module tests for the new controller/service (guard enforcement, CRUD
validation, including the admin-vs-member split on `/suppressed` vs `/active` — S3); a
Testcontainers integration test exercising `TriggersService.ingest()` end-to-end through an
automated path with an active window (asserts no incident opens, a `SuppressedTrigger` row and
`trigger.suppressed` audit entry are written) and through `ingestManual`/`ingestEdgeInvestigation`
(asserts suppression never applies). Plus, specifically regression-testing the senior design
review's must-fix findings:
- **M1 regression**: `VendorStatusService.declare()` during an active window scoped to match
  succeeds and opens/attaches an incident exactly as it would with no window active — never
  suppressed, and the match's `outcome` is never left in a state `outcome !== 'notified'` guards
  make permanently undeclarable.
- **M2 regression**: for each of the four fixed call sites (`ingestAlertmanager`,
  `GithubTriggerService.ingest`, `PagerDutyWebhookService.open`, `OpsgenieWebhookController.openOrAttach`),
  a unit test stubs `TriggersService`'s underlying ingest call to return a `'suppressed'`
  `TriggerResult` and asserts the caller's own outcome/status reads `'suppressed'` (not
  `'created'`/`'opened'`) with no audit-as-created row written and no empty-string `incidentId`
  treated as a success.
- **M3 regression**: `SelfMonService.createIncident` during an active window matching
  `{source:'cloudwatch', entityId:'landfall-<environment>'}` is suppressed — no incident row, a
  `SuppressedTrigger` row and `trigger.suppressed` audit entry are written instead — while an
  `append_raise`/`append_recover`/`circuit_breaker` branch (an already-open incident) is unaffected
  by the same active window.
**Target Platform**: `apps/core-api` (the single NestJS image; this feature adds no new
deployable process — no new `BACKGROUND_ROLES` role, since suppression is evaluated synchronously
inline with request handling, not on a schedule).
**Project Type**: Web service (NestJS backend) + a small React frontend addition.
**Performance Goals**: The window-active/scope-match check MUST add no more than a single indexed
tenant-scoped query (or a cached read of the tenant's small window set) to the existing
trigger-ingest request path — negligible next to the incident-creation transaction it may skip.
**Constraints**: UTC-only recurrence (no per-organization timezone exists anywhere in the schema
today — verified by grep; see research.md). Suppression must never apply to `ingestManual`,
`ingestEdgeInvestigation`, or a human-initiated call into `VendorStatusService.declare()` — the
three genuinely human-initiated paths (corrected from an earlier draft's "the two `ingestPath:
'session'` paths," which is exactly the M1 bug: `declare()` is human-initiated but does NOT carry
`ingestPath: 'session'`; see research.md R2). Enforcement is by an explicit `suppressible`/
`humanInitiated` argument each caller states, never by inspecting `IngestPath`.
**Scale/Scope**: A handful of windows per organization (this is an admin-authored noise-control
rule set, not a bulk-data feature) and a suppression-record volume bounded by the organization's
own automated-trigger traffic during configured windows.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | The only "build vs adopt" question this feature raises is the recurrence primitive. `research.md` R1 evaluates the existing `cron` package (already a transitive dependency via `@nestjs/schedule`, used today by `libs/observability/src/schedule/scheduled-job.ts` for periodic background jobs) and rejects it: `ScheduledJob` models a job firing at cron POINTS, not a bounded time RANGE a trigger delivery falls in or out of, and pressing cron syntax onto an admin who thinks "every night 02:00–03:00" trades five simple fields (days-of-week, start, duration) for parsing/DST-anchoring complexity this feature has no present use for. No new third-party dependency is introduced. |
| II. Security & tenant isolation | PASS | Both new tables carry `tenant_id` + RLS (`ENABLE`/`FORCE ROW LEVEL SECURITY`, a `tenant_isolation` policy, `GRANT ... TO landfall_app` — the identical shape `0061_vendor_status_watch`'s tenant-scoped tables use). Every read/write goes through `withTenant(prisma, tenantId, …)`. Management routes (create/edit/delete) and the suppression-history read (**corrected, S3**: FR-007/SC-003 say "administrator," so `GET .../suppressed` is admin-gated too, not member) require `RequirePermission('admin', {objectType:'organization', param:'slug'})`; the window list and active-windows summary stay `RequirePermission('member', …)` — the exact two-tier split `MetricsController`/`GovernanceSettingsController` already use, applied per-method within one controller (`PoliciesGuard`'s `getAllAndOverride` already supports this — research.md R6). No secret material is involved. |
| III. Stateless & N-up safe | PASS | The suppression check is a synchronous read inside the existing request-handling path (`TriggersService.ingest()`, and — **M3 addition** — `SelfMonService.createIncident()`, which reaches the same `MaintenanceWindowsService` through its own `@Optional()` dependency rather than a second mechanism), not a new background job — no new `BACKGROUND_ROLES` role, no in-process state, no lock needed (it is a read, not a claim). The only write on the suppress path (`SuppressedTrigger` insert + audit record) is a plain tenant-scoped insert, safe under N concurrent instances exactly as every other audit/timeline write already is. |
| IV. Event-sourced truth & provenance | PASS | A suppressed trigger explicitly does NOT become a timeline event (there is no incident to append one to) — it is instead a durable fact row (`SuppressedTrigger`, the `OpsgenieAlertLink`-style "derived index, not a timeline") plus a standard `AuditService.record()` entry (`trigger.suppressed`), giving it the same provenance shape (actor, action, target, tenant, outcome, metadata) every other trigger-path audit entry already has (`trigger.rejected`, `trigger.ingested`). Window management actions (create/update/delete) are likewise audited (`maintenance_window.created/updated/deleted`), attributed to the acting admin. Nothing here mutates or reinterprets existing timeline events. |
| V. Suggest only, one approval | PASS | No remediation, no execution, no comms send. This feature only decides whether an incident opens; it proposes nothing and approves nothing. Not applicable beyond "introduces no new approval surface." |
| VI. Monorepo & NestJS | PASS | New code lands entirely in `apps/core-api/src/maintenance-windows/` (new NestJS module) and `libs/persistence/prisma/schema.prisma` (new models), plus small additions to `apps/web/src`. No new repository, no Go. |
| VII. Spec-driven, test-backed | PASS | This plan's own artifacts (`contracts/maintenance-windows.md`, `data-model.md`) are the contract; Jest unit + Nest module tests + one Testcontainers integration test are scoped above and enumerated in `research.md`/will be broken into tasks by `/speckit-tasks`. |

**Integration Definition of Done** — N/A. This feature adds no externally-facing integration
(no new telemetry source, cloud account type, comms/paging provider, auth provider, or
source-control provider) — it is an internal noise-control configuration surface layered over
already-connected sources. The five-item gate in the constitution's Development Workflow section
does not apply; no row is filled.

**Post-design re-check (after Phase 1)**: unchanged — Phase 1 design (data-model.md, contracts/)
introduced no new violation and no new external dependency; the two new tables and one new
module fit the shapes already evaluated above.

**Post-review re-check (after the mandatory senior design review)**: still PASS, no new violation.
The review's 4 must-fix + 8 should-fix + 6 nits were all mechanism/completeness corrections
(the human/automated discrimination axis, four callers needing to branch on a widened outcome, a
fourth incident-creation path needing the same wiring, a non-compiling zod contract, a
read-permission mismatch against the spec's own wording, and several precedent/framing
inaccuracies) — none of them changed which principle this feature's design answers to or how. See
`research.md` for the full evidence trail behind each fix and `contracts/maintenance-windows.md`
for the corrected contracts.

**Mandatory senior design review** (constitution v1.3.0): RUN (Opus, adversarial) — 4 must-fix (3
feature-blocking: M1 wrong gate axis, M2 four callers mishandling a widened outcome, M3 an
uncovered fourth incident-creation path; M4 a migration-number coordination check), 8 should-fix,
6 nits. All resolved before `/speckit.tasks` — see `research.md`'s R2/R2b/R2c/R4/R5/R6/R7 and
`contracts/maintenance-windows.md` for the corrected design, and each fix's evidence trail (file,
line, concrete reproduction) inline there rather than restated here.

## Project Structure

### Documentation (this feature)

```text
specs/20260910-222116-maintenance-suppression-windows/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── maintenance-windows.md
└── tasks.md             # NOT created by this plan — /speckit-tasks, deliberately not run
```

### Source Code (repository root)

```text
apps/core-api/src/maintenance-windows/          # NEW module — sibling of triggers/, not inside it
├── maintenance-windows.module.ts               # Registers service + two controllers; imported
│                                                #   by TriggersModule (see research.md R4)
├── maintenance-windows.service.ts              # CRUD + the isSuppressed(tenantId, normalized,
│                                                #   entity, at) evaluator TriggersService calls
├── maintenance-windows.controller.ts           # Admin CRUD: /o/:slug/maintenance-windows
├── suppressed-triggers.controller.ts           # Member-read: /o/:slug/maintenance-windows/active
│                                                #   and /o/:slug/maintenance-windows/suppressed
├── window-schedule.ts                          # Pure, time-injectable recurrence evaluator
│                                                #   (no I/O, no NestJS) — the "small bespoke
│                                                #   evaluator" research.md R1 justifies building
└── *.spec.ts                                   # Unit tests for the above

apps/core-api/src/triggers/
├── triggers.service.ts                         # The `suppressible`-gated check at the top of the
│                                                #   private `ingest()` method, PLUS (M2 correction
│                                                #   — an earlier draft's "the ONLY change is one
│                                                #   line" framing was itself the gap that let the
│                                                #   four broken callers below go unnoticed) the
│                                                #   `suppressible` parameter threaded through
│                                                #   `ingestIdentityBearing`, `ingestManual`,
│                                                #   `ingestEdgeInvestigation`, and
│                                                #   `ingestVendorStatus`'s new `humanInitiated`
│                                                #   parameter — see contracts.md §2 for the full
│                                                #   call-site table.
├── triggers.service.ts (ingestAlertmanager)     # M2: return type widens to include 'suppressed',
│                                                #   branches instead of hardcoding 'opened'.
├── github.service.ts                           # M2: branches on outcome==='suppressed' before
│                                                #   auditing/returning 'created'.
├── github-webhook.controller.ts                # M2: ternary → three-way switch.
├── pagerduty.service.ts                        # M2: same branch in `open()`.
├── opsgenie-webhook.controller.ts              # M2: same branch in `openOrAttach()`.
└── alertmanager-webhook.controller.ts          # M2: `AlertmanagerIngestResponse.outcome` widens
                                                 #   (passthrough already correct, type-only change).

apps/core-api/src/selfmon/
├── selfmon.service.ts                          # M3: `@Optional() maintenanceWindows?` dependency
│                                                #   + the same isSuppressed/recordSuppressed check
│                                                #   inside `createIncident` only (not the
│                                                #   append_raise/append_recover/circuit_breaker
│                                                #   branches — those touch an already-open
│                                                #   incident). `IngestOutcome` gains `'suppressed'`.
└── selfmon.module.ts                           # + `MaintenanceWindowsModule` import inside the
                                                 #   `enabled` branch (research.md R4).

apps/core-api/src/vendor-status/
├── vendor-status.service.ts                    # `declare()` calls `ingestVendorStatus(...,
│                                                #   humanInitiated: true)` (M1).
└── vendor-status-poll.job.ts                   # Both call sites pass `humanInitiated: false` (M1).

libs/contracts/src/
├── maintenance-windows.ts                      # NEW — zod schemas + types shared by
│                                                #   core-api and apps/web (S1 fix: one flat
│                                                #   `z.object` + `.superRefine()`, not the
│                                                #   `.and()`/`discriminatedUnion` shape an earlier
│                                                #   draft used — see contracts.md §1)
└── trigger-events.ts                           # `TriggerOutcome` gains `'suppressed'` (M2).

libs/persistence/prisma/
├── schema.prisma                               # + MaintenanceWindow, SuppressedTrigger models
└── migrations/0062_maintenance_windows/        # NEW migration — 0062 verified next-available at
                                                 #   implementation time (M4, research.md R7); renumber
                                                 #   if a rebase finds it taken before merge.

apps/web/src/
├── api/maintenance-windows.ts                  # NEW — thin fetch wrappers (S2 correction: mirrors
│                                                #   api/governanceSettings.ts's admin/member-split
│                                                #   style, not api/metrics.ts's single-read shape)
├── pages/OrgDashboardPage.tsx                  # + `MaintenanceWindowBanner` inside the
│                                                #   `tab === 'incidents'` block, directly above
│                                                #   `incidentRows.map(...)` — the exact position
│                                                #   `<CoverageBanner slug={slug} />` already
│                                                #   occupies (S4/S5 correction: NOT alongside
│                                                #   `getOrgMetrics`/the `overview` tab), polled via
│                                                #   `refetchInterval: 30_000` (S4); a new
│                                                #   `SETTINGS_SECTIONS` entry
│                                                #   (`maintenance-windows`) for the admin UI below.
└── admin/MaintenanceWindowsConfig.tsx          # NEW (S2 correction: there is no
                                                 #   `pages/settings/` directory in this codebase —
                                                 #   the real precedent is `apps/web/src/admin/`,
                                                 #   e.g. `AdminAdmitConfig.tsx`) — admin CRUD UI +
                                                 #   suppression history, rendered by
                                                 #   `OrgDashboardPage.tsx`'s `settings` tab exactly
                                                 #   the way `AdminAdmitConfig`/
                                                 #   `RetractionDeliveryConfig` already are.
```

**Structure Decision**: A new sibling module (`apps/core-api/src/maintenance-windows/`) rather
than folding this into `TriggersModule` directly — the CRUD surface, the two new tables, and the
schedule-evaluation logic have no reason to live inside the trigger-gateway module's own file set,
and `TriggersModule` already imports several sibling feature modules for exactly this reason
(`IntegrationsModule`, `SourceInstallModule`). **Corrected framing (M2)**: an earlier draft of this
plan described the change inside `triggers.service.ts` as "the ONLY change is one line... at the
top of `ingest()`" — that framing is exactly what let four other callers (`ingestAlertmanager`,
`GithubTriggerService.ingest`, `PagerDutyWebhookService.open`, `OpsgenieWebhookController.openOrAttach`)
go unaudited for a new outcome value they'd mishandle (research.md R2c). The actual surface is: one
guarded check inside `ingest()`, a `suppressible` parameter threaded through `ingest()` and
`ingestIdentityBearing()` to every caller, `ingestVendorStatus`'s new `humanInitiated` parameter,
and four downstream callers updated to branch on the new `'suppressed'` outcome correctly — still
small and additive, but not "one line." Everything else about window definition, evaluation, and
audit lives in the new module, which `TriggersModule` (and, per M3, `SelfMonitoringModule`) import
and inject (`MaintenanceWindowsService`) the same way `TriggersModule` already imports
`IntegrationsModule` for `CONFIG_STORE` alone. See `research.md` R4 for the alternative considered
(folding into `TriggersModule` directly) and why it was rejected.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
