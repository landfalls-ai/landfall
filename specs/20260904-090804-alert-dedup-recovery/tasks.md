# Tasks: Alert Dedup and Recovery for Datadog and CloudWatch

**Input**: `specs/20260904-090804-alert-dedup-recovery/` (spec, plan, research R1–R8, data-model, contracts/ingest-outcomes.md, quickstart)
**Tests**: included (Principle VII).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Foundational (contracts and normalization)

- [x] T001 In `libs/contracts/src/trigger-events.ts` add `TRIGGER_EVENT_TYPES.TRIGGER_REPEATED = 'trigger.repeated'` and `TRIGGER_RECOVERED = 'trigger.recovered'` with `TriggerRepeatedPayloadSchema` / `TriggerRecoveredPayloadSchema` (data-model §3–4), and add `outcome` (required) + `reason?` to `TriggerResult` (§5); `ingest()` sets `outcome: 'opened'` so every existing caller is covered; export the types
- [x] T002 In `apps/core-api/src/triggers/triggers.types.ts` add `externalRef?: ExternalTriggerRef`, `deliveryIdSource?: 'provider' | 'derived'` and `kind?: 'trigger' | 'recovery' | 'no-data'` to `NormalizedTrigger`
- [x] T003 In `apps/core-api/src/triggers/normalize.ts` make `normalizeDatadog` produce `externalRef` (alert id or title+sorted-tags hash; event id → `deliveryIdSource: 'provider'`, else content hash → `'derived'`; `link` as url) and `kind` from `alert_transition` then `alert_type` (research R3); make `normalizeCloudWatch` produce `externalRef` (ARN or account/region/name; `StateChangeTime|NewStateValue` → `'provider'`, else `sha256(body)` → `'derived'`) and `kind` from `NewStateValue`; sha256 via `node:crypto`; every other normalizer untouched
- [x] T004 [P] Add `apps/core-api/src/triggers/normalize-datadog.spec.ts` and `normalize-cloudwatch.spec.ts` covering identity with and without ids, deterministic fallback hashes (tag order irrelevant), kind derivation for every transition/type/state, and that `title`/`entityHints`/`severityHints` are unchanged from today

**Checkpoint**: `pnpm nx run-many -t test,typecheck -p contracts core-api` green.

---

## Phase 2: User Story 1 + 2 — open, attach, record, ignore (Priority: P1)

**Independent Test**: the integration spec in T008 against a real stack.

- [x] T005 [US1] In `apps/core-api/src/triggers/triggers.service.ts` add `appendFollowUpAtNextSeq(org, incidentId, type, payload, actor)` (PagerDuty's `appendAtNextSeq`/`nextSeq` shape, three attempts on the `expectedSeq stale` conflict). PagerDuty keeps its own copy: its unit spec mocks the incidents service directly and would have to be rewritten to test a delegation, which buys nothing (the `selfmon` and `opsgenie-link` copies stay too)
- [x] T006 [US1] In `triggers.service.ts` rewrite `ingestAutomated` per research R4: no `externalRef` → `ingest()` as today; otherwise a DECISION-ONLY `withTenant` transaction (advisory lock on `trigger:<tenant>:<externalRef.id>`; `findOpenIncidentByExternalRef(tx, tenantId, system, id)` joining `incidents` with lower-cased `status` not in `DEFAULT_RESOLVED_STATUSES` from `@landfall/org-metrics` and not `archived`; replay check on `deliveryId` across `incident.triggered` / `trigger.repeated` / `trigger.recovered` ONLY when `deliveryIdSource === 'provider'`; return the decision), then OUTSIDE it the kind table (open via `ingest()` with `externalRef`; append `trigger.repeated` / `trigger.recovered` via T005; `ignored` with `reason`); header comment records the residual race exactly as the Alertmanager path does
- [x] T007 [US1] In `apps/core-api/src/triggers/triggers.controller.ts` (`TriggerIngestController.ingest`) switch to `@HttpCode(200)` and set `response.statusCode = 201` for `opened` through `@Res({ passthrough: true })`, the `pagerduty.controller.ts:52-73` pattern; keep the guard and body handling; add a comment in `resolve.ts:293` at the `state=OK` branch that opens no longer reach it
- [x] T008 [US1] Add `apps/core-api/src/triggers/triggers.service.dedup.spec.ts`: decision table with a fake `IncidentsService`/prisma (open room found / not found × trigger / recovery / no-data / replay), asserting which event is appended, that status is never changed, and the outcome/reason
- [x] T009 [US1] Add `apps/core-api/test/integration/trigger-dedup.integration-spec.ts` (quickstart "Integration"): Datadog trigger → 201 opened with `externalRef`; same body (with `event_id`) → 200 attached and NO second append (replay); same alert with a new `event_id` → 200 attached + one `trigger.repeated`; payload WITHOUT `event_id` sent twice with an unchanged body → both recorded as repeats (derived ids are never replay keys); recovery body (`alert_transition: Recovered`) → 200 recorded + one `trigger.recovered`, status unchanged; recovery for unknown alert → 200 ignored `no-open-incident`; human resolves (`status.changed resolved` via session) then trigger → 201 opened new incident; payload without `alert_id` attaches by title+tags; CloudWatch ALARM → OK → ALARM cycle with `AlarmArn`; a replayed CloudWatch message (same `StateChangeTime|NewStateValue`) never opens twice
- [x] T010 [P] [US1] Confirm `trigger.integration-spec.ts`, `opsgenie-ingest`, `trigger-pagerduty-hardening`, `selfmon-ingest`, `trigger-ingest-app` specs still pass unchanged (FR-010)
- [x] T010a [P] [US4] In `libs/org-metrics/src/metrics.ts` make `computeIncidentMetrics` treat status `archived` as not open (FR-013) with a unit test; in `apps/web/src/pages/OrgDashboardPage.tsx:207` include `archiv` in the ended-status regex so the list colours archived rooms as ended

**Checkpoint**: unit + the new integration spec green.

---

## Phase 3: User Story 2 — rendering (Priority: P1)

- [x] T011 [P] [US2] In `libs/warroom-ui/src/warroom/messageRenderers.tsx` add `SystemLine` cases for `trigger.repeated` (`⟳ <Provider> notified again · <message>`; no-data variant) and `trigger.recovered` (`✓ <Provider> reports the alert recovered · <message>`, tone success); in `ChatStream.tsx` add both to the allowlist; extend `messageRenderers.test.tsx` and `ChatStream.filterChatEvents.test.ts`
- [x] T012 [P] [US2] In `apps/web/src/pages/StatusPage.tsx` include `trigger.recovered` in the live feed (kind `recovery`, who = provider name) and add the header line "alert recovered <time> · room still open" when the latest provider entry is a recovery and the room is open
- [x] T013 [P] [US2] In `libs/scribe/src/postmortem.ts` fold `trigger.repeated` / `trigger.recovered` into timeline kinds `alert-repeated` / `alert-recovered` with the provider as actor; add a case to `libs/scribe/test/postmortem.spec.ts`
- [x] T014 [US2] Add `apps/web/test/e2e/alert-recovery.e2e.ts` (stubbed API, real bundle, gated like `governance.e2e.ts`): a room with trigger + two repeats + recovery shows the three chat lines; the Status page shows the header line and the recovery in the feed

---

## Phase 4: User Story 3 — documentation (Priority: P2)

- [x] T015 [P] [US3] `apps/docs/src/pages/integrations/Datadog.tsx`: payload block per contracts/ingest-outcomes.md (adds `alert_transition`, `alert_id`, `event_id`), a callout on what each enables and the title+tags fallback, and a sentence under "Point a monitor at it" that repeats and recoveries land on the open room
- [x] T016 [P] [US3] `apps/docs/src/pages/integrations/CloudwatchAlerts.tsx`: state that the forwarder needs no change, the alarm ARN is the identity, ALARM repeats attach, OK is recorded on the open room and never opens one, INSUFFICIENT_DATA is recorded or ignored
- [x] T017 [P] [US3] `apps/docs/src/pages/architecture/Integrations.tsx` "incident-triggering model": the open / attach / record / ignore outcomes, which sources have identity today, and that resolution stays a human decision

---

## Phase 5: User Story 4 — backlog cleanup (Priority: P2)

- [x] T018 [US4] Add `tools/archive-duplicate-alert-incidents.ts` (research R7, ts-node like `tools/mark-organization-internal.ts`): args `--org <slug> [--dry-run] [--api <base>]`, token from `$XDG_CONFIG_HOME/landfall/credentials.json` (default `~/.config/landfall/credentials.json`, keys `access_token` / `expires_at` ms; refuse an expired token) or `LANDFALL_TOKEN`; paginate `GET /o/:slug/incidents?limit=200&cursor=`, group open incidents by title + entity, keep newest per group, read each candidate's timeline and skip (and print) any with an entry whose `actorType` is `human` or `edge`, archive the rest with `status.changed { status: 'archived', reason: 'duplicate-alert', keptIncidentId }` at the next seq; print a summary; exit non-zero on any API error
- [x] T019 [US4] Document the script at the top of the file and in quickstart.md; export the grouping/skip logic and unit-test it (`tools/archive-duplicate-alert-incidents.spec.ts`); correct the stale memory note about the Node `getCachedAccessToken`

---

## Phase 6: Verification and delivery

- [x] T020 `pnpm nx run-many -t lint,typecheck,test -p contracts core-api warroom-ui web scribe docs`; run the new integration spec and the existing trigger specs with Testcontainers; run the e2e
- [x] T021 Open the PR to `dev` (identity `jhonny-landfalls`); after CI verify is green, merge under the standing CI-green authority
- [x] T022 (cleanup run and recorded; the live-trigger step needs the ingest token, see quickstart "Verified") After the dev deploy: quickstart "On dev after merge" steps 1 and 3; then run the cleanup script with `--dry-run`, review, run for real, run again to confirm idempotence; record counts in quickstart.md under "Verified" and update CLAUDE.md's Active-plan pointer

## Dependencies

Phase 1 → Phase 2 → (Phase 3 ∥ Phase 4 ∥ Phase 5) → Phase 6. T005 before T006; T008/T009 after T006/T007.

## Implementation strategy

MVP = Phases 1–2 (the ingest decision alone stops the bleeding). 23 tasks.
