# Tasks: Follow-ups and Jira Ticket Trace

**Input**: plan.md, research.md. Read the **Senior design review** resolution table first; it is binding over R1 to R9. Also data-model.md and contracts/.
**Tests**: required. Format: `[ID] [P?] [Story] Description`.

## Phase 1: Foundation

- [x] T001 [P] `libs/follow-ups` (new pure lib: project.json, tsconfig and jest following `libs/dual-track`, with the path alias in `tsconfig.base.json`):
  - `types.ts` and `events.ts` (builders for every `followup.*` type in data-model.md, each human payload carrying `displayName`);
  - `project.ts` `projectFollowUps(events)` with the fold rules, including review finding 15;
  - `candidates.ts` `deriveCandidates(events, improvements)` per review finding 9 (every `remediation.proposed` plus `reduceRemediation`), with exclusion and normalisation.
  - Exhaustive unit tests.
- [x] T002 [P] `libs/contracts/src/dto/follow-ups.ts`: zod DTOs for create, update, view, candidate and push result. Add all six `followup.*` types to `SERVER_ONLY_EVENT_TYPES`, and update `libs/contracts/test/human-only-events.spec.ts`. Add the optional `RelatedCandidate.openFollowUps` (max 5) in `room-events.ts`.
- [x] T003 Migration `libs/persistence/prisma/migrations/0077_incident_follow_ups/migration.sql`:
  - the table with every data-model column, including `last_seq`;
  - FORCE RLS and a `tenant_isolation` policy;
  - the indexes, including the partial one;
  - grants to `landfall_app` following migration 0070;
  - SECURITY DEFINER `landfall_list_follow_up_sync_tenant_ids()` following 0012/0061.
  - Add the Prisma model, then run `pnpm nx run persistence:db:generate`.
- [x] T004 libs/comms:
  - `jira-target.ts`: parse and format `jira:create:<KEY>`, and `isJiraChannel`.
  - `isHumanOnlyChannel`.
  - `canSend` rule branch refuses human-only channels.
  - `JiraCommsAdapter` (template `pagerduty-comms-adapter.ts`): it receives an injected `jiraWriteAccessFor(tenantId)` result containing a client, never a token. It re-checks the project, creates the issue with the label `landfall-fu-<followUpId>`, and returns `output: JSON {key}`.
  - Tests, including that a rule approval and a standing approval are refused for `jira:`.
- [x] T005 libs/integrations `jira-adapter.ts`:
  - an `IntegrationAdapter` with capability `ticketing` (add it to the `Capability` union and check exhaustive switches) and `configSchema` per data-model.md (siteUrl with no path or query);
  - `verify` = `GET /myself`, `validateReferences` = `GET /project/{key}`;
  - `docsPath: 'integrations/jira'`;
  - a `JiraClient` (`createIssue` with an Atlassian Document Format description and labels, `searchByLabel`, `getIssueStatus`) taking an injected fetch.
  - Contract tests with an injected fetch.
- [x] T006 core-api integrations and comms wiring:
  - register the Jira adapter;
  - add `'jira'` to `VERIFY_BEFORE_SAVE`;
  - `jiraWriteAccessFor(slug | tenantId)`, mirroring `pagerDutyWriteAccessFor`: `guardedFetch` client, `writeEnabled`, and the platform kill switch `platform_settings` key `jira_push_enabled` (missing means enabled);
  - in `CommsService`: register `JiraCommsAdapter` in `adaptersFor`; add `assertJiraDraftAllowed` in `draft()` (review finding 1); use `isHumanOnlyChannel` in `approve(viaStandingApproval)`, `approveByRule` and `deliveryFor`.
  - Tests for each refusal.
- [x] T007 Extract `CommsService.draftOnce(slug, incidentId, {idempotencyKey, channel, body, kind, extra, actor})` from `CatchUpService.draftApproveSend`, including the in-flight grace and the explicit `comms.message.failed{interrupted}` (finding 4). Migrate `CatchUpService` and `OnCallService.sendEscalationPage` to it, keeping their existing tests green.

## Phase 2: US1, follow-ups (P1)

- [x] T008 [US1] `apps/core-api/src/follow-ups/follow-ups.service.ts`:
  - list (fold, candidates, Jira status block, `pushAllowed`), create, update and dismiss;
  - actor `displayName` resolution (finding 7);
  - owner resolution from org members, with a 400 when not a member;
  - append via `IncidentsService.appendEvent` with an OCC retry loop;
  - a projection upsert guarded by `last_seq` (finding 6), and `rebuildFollowUpProjection`.
- [x] T009 [US1] `follow-ups.controller.ts` per contracts/http.md, plus `follow-ups.module.ts`, wired in `app.module.ts`. Unit tests for the service and controller.
- [x] T010 [P] [US1] `libs/org-ui/src/api/followUps.ts` (list, create, update, dismiss, push, `listMembers`) with an Edge proxy allow-list row for each in `apps/edge/src/daemon/ipc/proxy-allowlist.ts`. Run `apps/edge/test/proxy-allowlist.spec.ts`.
- [x] T011 [US1] `libs/org-ui/src/features/follow-ups/FollowUpsSection.tsx` and hooks, mounted unconditionally in `libs/org-ui/src/pages/PostmortemPage.tsx` near `LearningReviewSection`:
  - the list, with status, owner picker, edit and drop;
  - the candidates, with accept and dismiss;
  - an add form.
  - Text only, no markup; no em dashes; existing org-ui styles. RTL tests.
- [x] T012 [US1] `libs/warroom-ui`: system lines in `messageRenderers.tsx` for every `followup.*` type, added to `ChatStream.filterChatEvents`' allowlist (a handoff-brief lesson). A "Manage follow-ups" link goes to the postmortem page. Tests.

## Phase 3: US2, Jira push (P2)

- [x] T013 [US2] `FollowUpsService.pushToJira`, per research R4 and findings 1, 2, 4, 5 and 11:
  - refuse when already linked, not allowed, or in a practice room;
  - for attempt > 1, run the label search first;
  - `draftOnce` with key `followup:<id>:jira:<attempt>`, kind `jira-create` and `extra.followUpId`;
  - `comms.approve` as the member, then `comms.send`;
  - link only when not simulated, with a valid key and the URL derived from `siteUrl`.
  - `@Throttle` 10 per minute on the route.
  - Unit tests: concurrent clicks give one issue; simulated is never linked; a stale draft is recovered; a duplicate after a crash is found by label.
- [x] T014 [US2] The "Create in Jira" button in `FollowUpsSection`, showing the blocked reason, in-progress, the issue key link and the failure reason. Tests.
- [x] T015 [P] [US2] Mock: a `mock-jira` service in `deploy/docker/docker-compose.yml` with `deploy/docker/mock-jira/initializerJson.json`, per contracts/jira-mock.md (`mock-buzz-relay` pattern).

## Phase 4: US3, status flow-back (P3)

- [x] T016 [US3] `follow-up-jira-sync.job.ts`:
  - `@ScheduledJobProvider`, cron `*/10 * * * *`, `ownedBy: 'sweeps'`;
  - tenants via the SECURITY DEFINER function, tolerating it being missing;
  - per tenant, inside `withTenant`, `jiraWriteAccessFor` (read uses the same client) and up to 200 issues;
  - compare against projection columns, and append `followup.external_status` or `followup.external_unavailable` via `appendSystemEvent` (actor `follow-up-sync`) only on a change;
  - stop a tenant on 429;
  - also reconcile stale push drafts.
  - Register in `worker/worker-app.module.ts`. Unit tests.

## Phase 5: US4, recurrence (P4)

- [x] T017 [US4] `related-incidents.service.ts`: attach `openFollowUps` (open or in-progress, max 5, from `incident_follow_ups` inside `withTenant` with an explicit tenant filter) to each candidate. `RelatedIncidentsCard.tsx` renders them, with description, owner, status and link. Tests, including another tenant's follow-ups never appearing.

## Phase 6: Integration, docs, polish

- [x] T018 `apps/core-api/test/integration/follow-ups.integration-spec.ts` with an in-process fake Jira server. It covers:
  - create, update and dismiss;
  - another org's 404;
  - the generic comms route refusing `jira:create:OTHER`;
  - push yielding one issue under concurrent clicks;
  - a synthetic room never pushing;
  - a status flip to done marking the follow-up done;
  - related `openFollowUps`;
  - `followup.*` refused on the public append route.
- [x] T019 Docs:
  - `apps/docs/src/pages/integrations/Jira.tsx`: setup, API token, project, write enable, the PII note, and that status flows one way;
  - a `nav.ts` entry, an `App.tsx` route and a `DocsIndex` card;
  - a ticketing row on `architecture/Integrations.tsx`;
  - `specs/NEXT-SPEC.md`: the tenant offboarding purge note.
- [x] T020 `pnpm nx affected -t lint typecheck test --base=origin/dev`, all green, with the edge suite run with submodules. Run the integration spec alone.
- [x] T021 Screenshots against a local stack plus the mock: the follow-ups section with candidates, a linked follow-up, the room lines, and the related card. Write them to `screenshots/` and docs images where the guide uses them. Write `verification.md` (what ran and what could not: a real Jira site, Jira-side screenshots).
- [x] T022 Tick the tasks, set the spec Status, open the PR with screenshots, merge when verify is green, and confirm the deploy.
