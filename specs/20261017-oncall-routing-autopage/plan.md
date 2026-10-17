# Implementation Plan: Routing Rules and Automatic Paging

**Branch**: `feat/oncall-routing-autopage` | **Date**: 2026-10-17 | **Spec**: [spec.md](./spec.md)

## Summary

The building blocks:
- **Rules table.** Ordered per-org routing rules in a new FORCE-RLS table, `oncall_routing_rules` (migration `0083`).
- **Evaluator.** A pure evaluator in `libs/oncall/src/routing.ts`, using luxon for support hours.
- **Alert facts at ingest.** Ingest stamps a small, capped `routing` object on `incident.triggered`: tags, state, priority and proposed severity, never the raw payload.

How routing runs:
- **Instant path.** An `AutoPageReactor` (`reactors` role, background-worker) routes each newly opened incident.
- **Backstop.** A per-minute sweep inside the existing escalation sweep catches missed events and releases held pages.
- **Decision record.** Each decision is one server-only `oncall.routing.decided` event.

How a high-urgency, approved decision pages:
1. `resolveOnCall` with the chosen policy.
2. Step-1 responders are paged through the existing comms gate (`draftMessageOnce`, `pagingIdempotencyKey`, contact order from feature 20261017-oncall-contact-details), approved by the named system rule **`routing-auto-page`**. The gate accepts it only for `kind: 'page'` on Slack and email channels.
3. The escalation sweep then follows the **routed policy**, which is a new chain tier above category, default and fallback.

Safeguards:
- An admin approval versioned to the rules and their routed policies (append-only `oncall_autopage_approvals`).
- One round per incident and a per-org cap, both enforced by a unique-keyed `oncall_autopage_rounds` table.
- The env off switch `AUTO_PAGE_ENABLED`.
- The constitution entry (v2.3.4; renumbered from v2.3.3 when merging dev, whose business-impact rule took v2.3.3).

## Technical Context

**Stack**: existing core-api, `@landfall/oncall` (luxon already present), `@landfall/comms`, the event bus, and `ScheduledJobRegistry` via the existing escalation sweep. No new dependency.
**Storage**: migration `0083`: `oncall_routing_rules`, `oncall_autopage_approvals` and `oncall_autopage_rounds`, all FORCE RLS, plus a SECURITY DEFINER tenant enumerator for the backstop if the escalation sweep's own enumeration does not already cover it.
**Testing**:
- Pure evaluator: conditions, order, catch-all, hold/skip, DST, dynamic urgency.
- Gate tests for the new rule.
- Reactor and sweep unit tests: idempotency, the cap, exclusions, held release.
- Testcontainers end to end: alert in, page out, escalation follows the routed policy, repeat does not re-page.
- org-ui tests for the rules panel.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt | PASS | No new infrastructure. Reuses the bus, the scheduled jobs, the comms gate, the on-call port and luxon. |
| II. Tenant isolation | PASS | New FORCE-RLS tables, `withTenant` plus explicit filters, admin-guarded writes, member-readable rules. Routing attributes are capped and never include the raw payload or secrets. |
| III. N-up safe | PASS | The reactor and the sweep can race safely: a unique `(tenant_id, incident_id)` on `oncall_autopage_rounds` is the claim, and `pagingIdempotencyKey` plus `draftMessageOnce` stop double pages. The cap is counted from that table, so it is durable. |
| IV. Event-sourced | PASS | `oncall.routing.decided` records every outcome (paged, held, low-urgency, not-approved, rate-limited, no-match, excluded, failed) with the rule, rules version, policy and urgency. Pages leave the standard comms trail with `contactChoice`. |
| V. One approval | **ACCEPTED DEVIATION (constitution v2.3.4, new entry)** | The automatic first page has no per-message human approval. It is admin-opted-in and versioned to the exact rules and policies. Its fixed-template page goes only to people the org's own policy names, through the one comms gate, under the named rule `routing-auto-page`. It is limited to `kind: 'page'` on Slack and email, and never to PagerDuty, Opsgenie or Jira (those stay human-only per v2.3.2). It is stopped by `AUTO_PAGE_ENABLED=false`, and practice and demo rooms never page externally. |
| VI. Monorepo | PASS | `libs/oncall`, `libs/comms`, `libs/contracts`, `apps/core-api/src/native-oncall` (routing routes) and `src/oncall` (reactor and sweep), `libs/org-ui`, `apps/docs`, `.specify/memory/constitution.md`. |
| VII. Test-backed | PASS (planned) | As listed above. |

## Research (decisions)

- **R1 Hook point.** Use a reactor on `incident.triggered` in the background-worker, not inline in ingest: the trigger-ingest process has no on-call or comms modules, and ingest has a transaction-time concern. A sweep backstop covers at-most-once bus delivery. Only `incident.triggered` routes; `trigger.repeated` and `trigger.recovered` never page.
- **R2 Alert facts.** `incident.triggered` persists no tags or priority today. Ingest adds `routing: {severity, state, priority, tags: {k: v}}` through the existing `extraTriggeredPayload` mechanism, capped at 20 tags of 64 characters, without `rawPayload`.
- **R3 Exclusions.** Skip incidents that are synthetic (practice or demo), self-monitoring (`selfmon.marked` or `ingest: 'sns'`), sourced from PagerDuty or Opsgenie (the vendor already pages), or human-declared (manual, edge-investigation, vendor-status, heartbeat). Each records `excluded{reason}`.
- **R4 Approval.** A separate append-only `oncall_autopage_approvals` table, grant or revoke, holding `rulesVersion` = a hash of the ordered enabled rules (conditions, actions, hours) and the fingerprint of every native policy they route to. It is valid only if the latest row is `granted` and its version equals the current one. The escalation standing approval is a separate decision and is unchanged.
- **R5 Chain tier.** The escalation sweep reads the newest `oncall.routing.decided` with outcome `paged` and builds the chain from its policy. Precedence: routed policy > confirmed category > default > fallback. It uses its own chain identity, and step 1 counts as attempted, because the auto page sent it.
- **R6 Urgency.** High pages. Low pages nobody: it records the decision and posts a room line. Dynamic is high when the proposed severity is sev1 or sev2, or the alert state is alarm or critical; otherwise low.
- **R7 Support hours.** A rule carries `{zone, windows: [{days, from, to}], outside: 'hold' | 'skip'}`. Hold records `held{until}`, and the sweep releases it when the window opens if the incident is still open. Skip continues to the next rule.
- **R8 Cap.** At most 10 rounds per tenant per 10 minutes (env-configurable), counted from `oncall_autopage_rounds`. Past it, record `rate-limited`.
- **R9 PagerDuty-sourced orgs.** A rule may route to a PagerDuty policy id, which is read only to find responders. The pages are Landfall's own Slack and email. Nothing is ever written to PagerDuty automatically.
- **R10 Dry run.** `POST /o/:slug/oncall/native/routing/test {alert}` returns `{ruleId, policy, urgency, hours: 'open' | 'hold' | 'skip', outcome}`. It writes and sends nothing.

## Senior design review

Run 2026-10-17 by a more capable model than the plan's author, read-only. It produced 8 MUST-FIX, 10 SHOULD-FIX and several NOTE findings. **This table is binding and overrides the summary and R1 to R10 where they conflict.**

| # | Binding resolution |
|---|---|
| 1 | The reactor listens to **`severity.proposed`** (seq 1 on every ingest path), not `incident.triggered`. Before writing, it re-reads the timeline and defers to the backstop if the seed is incomplete: fewer than 2 events, or 3 when `suggestCategoryForSource(source)` is non-null. Routing facts are read from the seq-0 `incident.triggered`. |
| 2 | **The auto page walks the chain itself**: `readEscalationPolicy({policyIds: [routed]})` returns stable levels. It records `oncall.escalation.skipped` for empty levels, pages the first non-empty level through the escalation-page path (so `oncall.escalation.paged` is recorded and `attemptedEscalationLevels` sees it), and appends `oncall.resolved` with those responders, so the roster, join states and in-room ack work. |
| 3 | **One approval covers a routed chain.** For a chain whose source is a routing decision, the sweep accepts the **auto-page approval** (versioned to the rules and every routed native policy fingerprint) as the authority for levels 2 and beyond, instead of the 056 standing approval. The 056 approval is unchanged for non-routed chains. This is stated in the constitution entry and on the approval card ("Approving lets Landfall page the routed policy's people, step by step, without a click"). |
| 4 | `NormalizedTrigger` gains an optional bounded `tags?: Record<string, string>` (20 keys; 64-character keys and values), filled by each provider's `normalize`: datadog (from `tags`), alertmanager and grafana (labels), cloudwatch (dimensions), opsgenie, cortex-xdr and remote. `ingest()` builds `routing: {severity, state, priority, tags}` from `normalized` plus `resolveTrigger` and puts it on the triggered payload itself, with an optional `routing` field on `IncidentTriggeredPayloadSchema`. The category comes from `suggestCategoryForSource(source)`. Selfmon and practice are excluded before routing. Update the `triggers.service.dedup.spec.ts` argument assertions. |
| 5 | The claim runs in one `withTenant` transaction holding `pg_advisory_xact_lock(hashtext('autopage:' + tenantId))`: check the per-incident decision row, count `paged` decisions in the window, insert the decision row, commit. The page is sent after commit, keyed by `pagingIdempotencyKey`. A held decision's row records `release_at`, and its `paged` count is taken at release. |
| 6 | One **decisions table** with a row per incident for **every** outcome: unique `(tenant_id, incident_id)`, plus `outcome`, `rule_id`, `rules_version`, `policy_ref`, `provider_id`, `urgency`, `release_at` (nullable), `paged_at` and `reason`. Add an index on `incidents (tenant_id, created_at)`. The backstop reuses the `landfall_list_open_incident_tenant_ids()` enumerator (0045) and queries `incidents LEFT JOIN decisions` for recent unrouted incidents, plus `release_at <= now()` for holds. There is a per-tenant entry point for tests. No new SECURITY DEFINER enumerator. |
| 7 | A rule registry in `libs/comms/src/messages.ts`: `SYSTEM_APPROVAL_RULES = {'catch-up-brief': {kinds: ['catch-up-handoff', 'catch-up-resolve']}, 'routing-auto-page': {kinds: ['page']}}`. `reduceMessage` and `canSend` accept a system approval only when the rule exists, the message kind is listed, and the channel is not human-only. `approveByRule` takes a key of that map. Drafts go through `draftMessageOnce` with actor `{type: 'system', id: 'routing-auto-page'}` and `inFlightGraceMs`. The `slack:unmatched:` sentinel is refused at draft time and recorded as `failed{reason: 'unreachable'}`. The "ONE named rule" comment is updated. |
| 8 | Share links are minted with the auto-page approval's admin user id (the 056 precedent). The drafted payload records `approvedByUserId` and `rulesVersion`. |
| 9 | The routed tier is added to **both** sweep paths: `sweepNativeIncident`, per incident, with `pre = initialRoundLevels(routedChain, ...)`, and `sweepIncident` for PagerDuty-sourced orgs. The routed policy id is read from the decision row and resolved past the outstanding gate, following the category precedent. |
| 10 | `AUTO_PAGE_ENABLED` (default true) sits next to `CATCH_UP_AUTO_SEND`. When false, nothing is auto-paged, held releases are not sent, and routed chains do not escalate. 056 chains are unaffected. |
| 11 | Real delivery requires the org's real-egress opt-in. Otherwise the room shows the simulated page (SC-001 wording). |
| 12 | Exclusions add `buzz`. `github` and `remote` route. |
| 13 | Recorded in the assumptions: identity-less sources (opsgenie, sentry, coralogix) open one incident per delivery, so the per-org cap is the brake; a PagerDuty-sourced org whose monitor also notifies PagerDuty directly can double-page. |
| 14 | Routes to PagerDuty policies are versioned by policy id only. A PagerDuty-side edit does not withdraw the approval (the same accepted gap 056 records). |
| 15 | Constitution **v2.3.4** entry, worded as the review specifies: names `routing-auto-page`; kind `page` only, to a person by Slack DM or email; human-only channels stay refused; versioned admin opt-in that also covers the routed chain's later steps; `AUTO_PAGE_ENABLED=false`; real-egress opt-in; practice, demo and self-monitoring excluded; "A plan MUST NOT cite this entry for any other message kind or add a rule name without its own entry". It reconciles v2.3.1 by stating that "paging channel" there means a write to a paging provider, not a page to a person. |
| 16 | `oncall.routing.decided` goes in `SERVER_ONLY_EVENT_TYPES`. |
| 17 | Data model: see data-model.md. |
| 18 | UI: a RoutingRulesPanel between PoliciesPanel and SourcePanel. The auto-page approval card goes beside the 056 card. API in `nativeOnCall.ts`, plus Edge allow-list rows and a docs section. |
| Notes | Dynamic urgency is decided once, at open (written in US4). A failed delivery records `failed` and a room line. The tests to add are listed in tasks. |
