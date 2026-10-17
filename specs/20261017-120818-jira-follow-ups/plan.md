# Implementation Plan: Follow-ups and Jira Ticket Trace

**Branch**: `20261017-120818-jira-follow-ups` | **Date**: 2026-10-17 | **Spec**: [spec.md](./spec.md)

## Summary

Follow-ups are incident-scoped action items, event-sourced on the incident timeline (`followup.*` events, folded by a pure `projectFollowUps` in a new `libs/follow-ups`). A rebuildable, tenant-RLS projection table (`incident_follow_ups`, migration `0077`) serves the two cross-incident reads: the Jira status poll and recurrence surfacing.

- **Candidates** are derived deterministically from the incident's unapplied remediation suggestions and its learning-review improvements. There is no model call.
- **Jira** is a new integration adapter (capability `ticketing`) plus a `JiraCommsAdapter`. Pushing a follow-up is a comms message to channel `jira:create:<PROJECT>`, drafted and approved by the clicking member and sent through the one comms gate, the same way paging sync (195) writes to PagerDuty. The returned key and URL become a `followup.linked` event.
- **Status flow-back** is a read-only 10-minute sweep over linked, not-done follow-ups.
- **Recurrence**: `related.suggested` candidates gain a snapshot of each past incident's open follow-ups.
- **UI**: a Follow-ups section in the existing postmortem page, room-feed lines for the events, and the follow-ups on the related-incident card.

## Technical Context

**Language/Version**: TypeScript 5, Node 20, React 18
**Primary Dependencies**: existing NestJS core-api, `@landfall/comms`, `@landfall/integrations`, Prisma. No new npm dependency; the Jira REST API v3 is called with `fetch`.
**Storage**: timeline events (truth), plus `incident_follow_ups` (migration `0077`, rebuildable projection, FORCE RLS). Secrets go through `SecretsBackend`.
**Testing**: Jest unit tests for libs and core-api, Testcontainers integration with an in-process fake Jira HTTP server, and Vitest/RTL for the UI.
**Target Platform**: core-api, web SPA, docs site.
**Project Type**: monorepo web service + SPA.
**Performance Goals**: push under 3 s p95 (one Jira call). Status lag of at most 10 min plus Jira's own.
**Constraints**: at-most-once Jira issue per follow-up (SC-002); tenant isolation (FR-017); no model calls.
**Scale/Scope**: tens of follow-ups per incident; per-tenant poll capped at 200 issues per tick.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | The tracker is Jira itself; we only integrate. It is called through Jira's public REST API v3 with platform `fetch` and no SDK. Polling reuses `ScheduledJobRegistry`, secrets reuse `SecretsBackend`, and the push reuses the comms gate. Webhooks were rejected (research R6). |
| II. Security & tenant isolation | PASS | New routes sit on member/admin guards (`SessionAuthGuard`, `PoliciesGuard`, `@RequirePermission`). The new table has FORCE RLS plus a `tenant_isolation` policy and is read inside `withTenant` with an explicit tenant filter. The poll enumerates tenants through a SECURITY DEFINER function (migration 0012 / vendor-status pattern). The Jira token lives only in `SecretsBackend`. The site URL is SSRF-checked through `urlPolicy`. `followup.*` types are added to `SERVER_ONLY_EVENT_TYPES`, so they are writable only through validated routes. Owners are shown by display name only. |
| III. Stateless & N-up safe | PASS | The push dedupes on the first write, a `comms.message.drafted` keyed `followup:<id>:jira:<attempt>`, using the `sendEscalationPage` re-read/`expectedSeq` loop. The poll runs under the job's `DistributedLock`, and its appends are idempotent: a status event is written only when the status changed since the last one on the timeline. |
| IV. Event-sourced truth & provenance | PASS | Every follow-up change is a timeline event with an actor. Current state is `projectFollowUps(events)`. The table is a projection, upserted after each append and rebuildable from the timeline (`rebuildFollowUpProjection`). Candidates carry their source reference. |
| V. Suggest only, one approval | PASS | No remediation is approved or executed. A Jira issue is an outbound message to the team's own tracker, sent only through the comms gate and approved per message by the member who clicked, under their own identity. This is the same precedent as paging sync (195), where PagerDuty writes are comms messages. `canSend`'s rule-approval branch (constitution v2.3.1) MUST refuse `jira:` channels exactly as it refuses paging channels (research R4). Status read-back is read-only access. Landfall never edits an issue after creating it (FR-014). |
| VI. Monorepo & NestJS | PASS | `libs/follow-ups` (new, pure), `libs/integrations`, `libs/comms`, `libs/contracts`, `apps/core-api/src/follow-ups` (new module), `libs/org-ui`, `libs/warroom-ui`, `apps/docs`, and `deploy/docker` (mock). |
| VII. Spec-driven, test-backed | PASS (planned) | Contracts in `contracts/`. Unit tests for the fold, candidates, adapters and gate. A Testcontainers spec covers create, push against the fake Jira, dedupe, poll and related surfacing. RTL tests cover the UI. |

**Integration Definition of Done**

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + screenshots | PLANNED | `apps/docs/src/pages/integrations/Jira.tsx`, a `nav.ts` entry, a `DocsIndex` card and an `App.tsx` route. Screenshots of Landfall's side come from the local mock. Jira-side screenshots need a real Jira site and are recorded as owed in `verification.md`. |
| 2. Dynamic agent access via signal catalog | N/A | Jira is a work tracker, not a telemetry source. The undefined "ticket-context read plugin" in #2033 is out of scope (spec). |
| 3. Can open an incident from its own signal | N/A | Jira issues do not raise incidents in this feature. |
| 4. Shared "Integrations Architecture" page updated | PLANNED | `apps/docs/src/pages/architecture/Integrations.tsx` gains a ticketing row: capability, push through the comms gate, read-only poll. |
| 5. Locally runnable with no real credentials | PLANNED | A `mock-jira` MockServer in `deploy/docker/docker-compose.yml`, plus an in-process fake Jira for tests. |

**Post-design re-check**: unchanged.

**Mandatory senior design review**: run 2026-10-17, 20 findings (10 MUST-FIX), all resolved. The resolution table in research.md is binding over the original R1 to R9 text. Principle V is recorded in constitution v2.3.2, Platform Constraints, as "outbound writes to a paging provider or a work tracker are comms messages".

## Project Structure

```text
specs/20261017-120818-jira-follow-ups/  spec, plan, research, data-model, quickstart, contracts/, checklists/, screenshots/, verification.md, tasks.md

libs/follow-ups/                         NEW pure lib
  src/types.ts  events.ts (builders)  project.ts (projectFollowUps)  candidates.ts (deriveCandidates)  index.ts
  test/*.spec.ts
libs/contracts/src/dto/follow-ups.ts     NEW zod DTOs (create/update/dismiss/push) + SERVER_ONLY_EVENT_TYPES += followup.*
libs/integrations/src/jira-adapter.ts    NEW IntegrationAdapter (capability 'ticketing'), verify=GET /myself, validateReferences=GET /project/{key}
libs/integrations/src/types.ts           Capability += 'ticketing'
libs/comms/src/jira-target.ts            NEW parse/format 'jira:create:<KEY>'; isJiraChannel
libs/comms/src/jira-comms-adapter.ts     NEW CommsAdapter, injected resolver, POST /rest/api/3/issue, output JSON {key,url}
libs/comms/src/messages.ts               canSend rule branch also refuses jira channels
libs/persistence/prisma/schema.prisma    IncidentFollowUp model
libs/persistence/prisma/migrations/0077_incident_follow_ups/migration.sql   table, FORCE RLS, policy, SECURITY DEFINER tenant enumerator
apps/core-api/src/follow-ups/            NEW FollowUpsModule
  follow-ups.service.ts        create/update/dismiss/list/candidates/push, projection upsert + rebuild
  follow-ups.controller.ts     routes (contracts/http.md)
  jira-client.ts               resolver: config + secrets → {baseUrl,email,token,issueType,writeEnabled}; getIssueStatus
  follow-up-jira-sync.job.ts   10-min ScheduledJob, ownedBy 'sweeps'
apps/core-api/src/comms/comms.service.ts       register JiraCommsAdapter in adaptersFor
apps/core-api/src/integrations/integrations.service.ts   register JiraIntegrationAdapter
apps/core-api/src/org-memory/related-incidents.service.ts   attach openFollowUps per candidate
libs/contracts/src/dto/room-events.ts    RelatedCandidate.openFollowUps? (optional)
apps/core-api/src/app.module.ts, worker/worker-app.module.ts   wire module/job
libs/org-ui/src/api/followUps.ts         NEW api fns (+ listMembers), each with an Edge proxy allow-list row
libs/org-ui/src/features/follow-ups/     NEW FollowUpsSection (+ hooks) mounted in PostmortemPage
libs/warroom-ui/src/warroom/             messageRenderers + ChatStream allowlist for followup.*, RelatedIncidentsCard open follow-ups
apps/edge/src/daemon/ipc/proxy-allowlist.ts    rows for any new warroom-ui/org-ui api functions
apps/docs/src/pages/integrations/Jira.tsx, nav.ts, App.tsx, DocsIndex.tsx, architecture/Integrations.tsx
deploy/docker/docker-compose.yml + deploy/docker/mock-jira/initializerJson.json
```

**Structure Decision**: a new `FollowUpsModule` imports `IncidentsModule`, `CommsModule` and `IntegrationsModule`. `RelatedIncidentsService` (OrgMemoryModule) reads the projection table directly through `withTenant`. That is the same direct RLS-read pattern `room-context.service.ts` uses to avoid module cycles.

## Complexity Tracking

| Choice | Why | Simpler alternative rejected |
|---|---|---|
| A projection table beside the event-sourced truth | The poll and recurrence must find follow-ups across incidents. `timeline_events` is indexed only on `tenantId` and `(incidentId, seq)`, so a by-type scan reads whole tenant timelines. | Extending `Improvement`: it is a mutable, model-sourced, org-level row (#621 requires events), and mixing human action items into the learning review's recommendations would blur both. |
