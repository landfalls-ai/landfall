# Tasks: Routing Rules and Automatic Paging

**Input**: spec.md, plan.md (the **Senior design review** table is binding), data-model.md.
**Tests**: required.

## Backend

- [x] T001 Constitution **v2.3.4** (renumbered from v2.3.3 at the dev merge): a Platform Constraints accepted-deviation entry for `routing-auto-page`, worded per review #15, plus a Sync Impact Report and a version bump.
- [x] T002 libs/comms rule registry (#7): `SYSTEM_APPROVAL_RULES` used by `reduceMessage`, `canSend` and the `approveByRule` signature. The kind and human-only checks are enforced. Gate tests: the new rule is accepted for a page on Slack and on email; refused for other kinds, for paging and Jira channels, for an unknown rule and for a human approval with a forged rule. Catch-up behaviour is unchanged.
- [x] T003 Routing facts (#4):
  - `NormalizedTrigger.tags`, bounded, filled by datadog, alertmanager, grafana, cloudwatch, opsgenie, cortex-xdr and remote `normalize` (with provider tests);
  - `routing` on the triggered payload in `ingest()`;
  - the optional `routing` field in `IncidentTriggeredPayloadSchema`;
  - the `dedup.spec` assertions updated.
- [x] T004 Migration `0083` and the Prisma models per data-model.md (renumbered from 0082 when merging dev, whose business-process subscriptions took 0082).
- [x] T005 `libs/contracts`: zod for rules (conditions, action, hours), the test-rules request and response, and the approval views. `oncall.routing.decided` goes in `SERVER_ONLY_EVENT_TYPES` (#16), and the human-only events test is updated.
- [x] T006 `libs/oncall/src/routing.ts`, a pure `evaluateRouting(rules, facts, atIso)` covering:
  - conditions (AND across fields, OR within one);
  - order and the catch-all;
  - support hours with hold and skip, using luxon, with DST and windows wrapping midnight;
  - dynamic urgency;
  - `rulesVersion` (the hash input).
  - Exhaustive tests.
- [x] T007 Rules CRUD, reorder, the test-rules dry run, and auto-page approval status, grant and revoke in the native-oncall controller and service. Admin writes, member reads, and an audit record on every change. Unit tests.
- [x] T008 `AutoPageService` plus a reactor in OnCallModule (`reactors` role) on `severity.proposed` (#1):
  - check the seed is complete;
  - check exclusions (#12);
  - evaluate the rules;
  - claim under the advisory lock with the cap (#5);
  - record the decision row and `oncall.routing.decided`;
  - for a paged decision: walk the chain (#2), with `oncall.escalation.skipped` for empty levels and the first non-empty level paged through the escalation-page path with rule approval (#7). Links are minted as the approver (#8), contact order comes from `contactFor`, and `oncall.resolved` is appended with those responders;
  - honour `AUTO_PAGE_ENABLED` (#10) and the not-approved, low-urgency, no-match, held and failed outcomes.
  - Unit tests.
- [x] T009 Backstop in the escalation sweep (#6): recent unrouted incidents, and held releases whose window is open, through the per-tenant entry point. The index on `incidents (tenant_id, created_at)` is in the migration.
- [x] T010 Routed chain tier in **both** sweep paths (#3, #9):
  - the auto-page approval authorises levels 2 and beyond of a routed chain;
  - `pre` uses `initialRoundLevels`;
  - PagerDuty-sourced orgs go through `sweepIncident`.
  - Tests: PagerDuty and native chains with no routing decision are byte-identical.
- [x] T011 `AUTO_PAGE_ENABLED` and the cap settings in config.
- [x] T012 Integration spec `oncall-routing.integration-spec.ts`:
  - an alert opens an incident, it is routed, and step 1 is paged;
  - a repeat does not re-page;
  - not approved means no page;
  - an empty step 1 is skipped and step 2 paged;
  - escalation follows the routed policy;
  - the cap under concurrency;
  - a missed reactor is caught by the backstop;
  - a held release;
  - excluded sources (practice, selfmon, pagerduty);
  - the seq race (ingest is never 500'd);
  - a PagerDuty-sourced org routed to a PagerDuty policy pages by Slack or email and writes nothing to PagerDuty.

## Frontend

- [x] T013 org-ui api (`nativeOnCall.ts`) plus Edge proxy allow-list rows.
- [x] T014 `RoutingRulesPanel` in OnCallTab:
  - a list with order (up/down), enable, edit and delete;
  - an editor for conditions, policy, urgency and support hours (reuse zones.ts);
  - a catch-all;
  - a "Test rules" dry run (paste a sample alert or pick fields).
  - Member read-only view. RTL tests.
- [x] T015 An auto-page approval card next to the escalation approval card: status, grant, revoke, "needs re-approval", and copy that names the effect (pages people automatically, step by step).
- [x] T016 Room lines for `oncall.routing.decided` (each outcome), added to the ChatStream allowlist.
- [x] T017 Docs: a routing and auto-paging section on the native on-call page (rules, testing, urgency, hours, approval, off switch, what is never paged).

## Ship

- [x] T018 `nx affected` verify (rely on CI for Edge in the shared checkout). Run the integration spec alone.
- [x] T019 Screenshots: the rules panel, the editor, the test-rules result, the approval card, and a room showing "Paged automatically by rule ...". `verification.md`.
- [x] T020 PR, merge when green, confirm the deploy.
