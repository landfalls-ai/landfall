# Research: Native On-Call

Verified against `origin/dev` at f93539c1.

## R1. Build decision and options evaluated (Principle I)

- **Keep PagerDuty-only**: the status quo. An org without PagerDuty has no on-call; rejected by the operator decision.
- **Opsgenie**: end of sale, with support ending April 2027. Not a destination.
- **Grafana OnCall OSS**: entered maintenance on 11 March 2025; the archive was announced on 24 March 2026 and the GitHub repository went read-only on 5 June 2026 (`pitch/text/2026-09-27-strategy-review.md`). Adopting an archived project means owning it anyway.
- **incident.io, Rootly, Datadog On-Call**: paid SaaS, the same structural position as PagerDuty. They could be added later as more `OnCallProvider`s; `docs/architecture/pluggability-map.md` already anticipates `incidentio` and `grafana-oncall` values.

**Decision**: build native scheduling as a fourth provider behind the existing port, adopting libraries for the hard generic parts (R2). The PRODUCT_PLAN §12 question is answered for on-call scheduling; status pages remain open there.

## R2. Time-zone arithmetic

**Decision**: `luxon` (MIT; IANA zones through `Intl`, DST-correct `plus({weeks})` in a zone, mature, CJS + ESM).

**Rejected**:
- Hand-rolled `Intl.DateTimeFormat` math: DST-edge bugs are likely and hard to see.
- `@js-temporal/polyfill`: larger and still a polyfill.
- `date-fns-tz`: workable, but its zone arithmetic is less direct.

## R3. Schedule semantics (the engine contract)

- **Layer**: `startsAt` (a local date-time in the schedule zone), optional `endsAt`, `shift` (`{kind: 'daily'} | {kind: 'weekly'} | {kind: 'hours', hours: 1..336}`), `handoffTime` `HH:mm` local, `members` (user ids, ordered), `restrictions` (`{days: ('mon'..'sun')[], from: 'HH:mm', to: 'HH:mm'}[]`; empty means always), and `precedence` (an integer; **higher wins**).
- **Rotation**: shift *n* starts at `anchor + n * length`, computed in the zone with luxon, so a weekly 09:00 handoff stays 09:00 local across DST. The anchor is the first handoff at or after `startsAt`. Member = `members[n mod members.length]`. An `hours` shift adds wall-clock hours in the zone. A "daily" or "weekly" shift adds calendar days or weeks.
- **Restrictions**: a moment is covered by the layer only if it falls in at least one restriction window, in local time. A window with `to <= from` wraps midnight.
- **Resolution at time t**: the newest-created override whose `[start, end)` contains t; else the highest-precedence layer that is active (`startsAt <= t < endsAt?`), has members, and has a restriction window covering t; else a gap.
- **Shifts listing**: walk the merged boundaries (layer rotation boundaries, restriction edges and override edges) inside `[from, to)`, emit contiguous segments `{start, end, userId | null, source: 'layer' | 'override' | 'gap', layerId?}`, and merge adjacent equal segments. Capped at 90 days and 2000 segments.
- **current / next for the port**: current = the segment containing now; next = the following segment with a different user, or a gap.

## R4. Mapping onto the existing port

`NativeOnCallProvider implements OnCallProvider`:
- `capabilities()` returns `{schedules: true, escalationPolicies: true, paging: true}`.
- `readOnCall({escalationPolicyIds})`: the responders of step 1 of each policy, resolved at now. Their role is `primary` for step 1, and `escalationPolicyRef` is the policy id.
- `readSchedules({scheduleIds})`: per schedule, `{scheduleId, outcome, current, next}` from the engine. The outcome is `no-coverage` on a gap. Responder ids are user ids, `name` is the display name and `email` is the user's email, so Slack matching works as today.
- `readEscalationPolicy({policyIds})`: per policy, `expandPolicy`:
  - steps are repeated `repeat + 1` times;
  - each step's targets are resolved (a schedule gives its current person, a member gives that member);
  - each step becomes a level `{level, responders, scheduleIds, waitMinutes}`;
  - a step that resolves to nobody is listed in `skippedSteps: [{step, reason: 'nobody-on-call', scheduleIds}]` and dropped from levels.
- `defaultEscalationPolicyIds()` returns `[org.oncallDefaultPolicyId]`. It must be non-empty, or the handoff sweep skips the org.
- `categoryEscalationPolicyId()` returns `null` in this slice (category routing stays PagerDuty-only, recorded).
- `page(draft)`: the same draft-only behaviour as the in-memory provider.

## R5. The escalation sweep and the standing approval

- **Wait times**: the sweep uses `chain.levels[current].waitMinutes ?? config.timeoutMinutes`. It is unchanged for PagerDuty, fallback and in-memory chains, which carry no `waitMinutes`.
- **Skipped steps**: when the sweep pages a level that has skipped steps before it, the `oncall.escalation.paged` payload carries `skippedSteps`, and the room line says "Step 2 skipped: nobody on call on Platform secondary".
- **Standing approval**: `escalationPolicyVersionOf(config)` versions the org timeout and fallback list. A native policy edit changes who can be paged automatically, so the approval version must include a hash of the native default policy's definition (step targets, waits, repeat). Editing the default policy then invalidates the standing approval, consistent with 056's intent. This is a small change in `escalation-approval.ts`, plus a test.

## R6. Source selection

- **Schema**: `organizations.oncall_source` (`'derived' | 'landfall'`; null means derived) and `oncall_default_policy_id` (uuid, nullable).
- **`tenantOnCallProviderId`**: if `oncall_source = 'landfall'`, return `'native'`. Otherwise keep today's connection-derived logic.
- **Incomplete setup**: if `oncall_source = 'landfall'` but there is no default policy, the native provider's reads return `lookup-failed` with reason `not-configured`, and the setting UI shows it as incomplete.
- **Route**: `PUT /o/:slug/oncall/source` is admin only and audited.

## R7. Audit

Every create, update or archive of a schedule, layer, override, policy or source calls `AuditService.record` (the `instructions.service.ts` pattern) with the actor, org, action and a target summary. No secrets are involved.

## R8. UI

- **Placement**: an org-ui `OnCallPage` (route `/o/:slug/oncall` or the app's equivalent routing, plus a nav entry next to Integrations).
- **Sections**:
  - Schedules: a list with now/next per schedule, and an editor (name, zone select from `Intl.supportedValuesOf('timeZone')`, layers with a member picker, shift, handoff and restrictions, and reordering with `@dnd-kit`, which is already a dependency).
  - A shifts list for the next 14 days, showing gaps.
  - Overrides: add/remove, self for members, anyone for admins.
  - Policies: steps, targets, waits and repeat.
  - Source: select Landfall, default policy, incomplete warning.
- **Times**: shown in the schedule's zone, with the browser's zone alongside.
- **Edge proxy**: every new org-ui api function gets a row.

## Senior design review

Run 2026-10-17 by a more capable model than the plan's author, read-only against f93539c1. It produced 17 findings: 6 MUST-FIX, 7 SHOULD-FIX, 4 NOTE. **This table is binding and overrides R3 to R8 where they conflict.**

| # | Finding | Binding resolution |
|---|---|---|
| 1 | The sweep never escalates along the default policy | Add `OnCallService.resolveDefaultEscalationPolicy(slug)` (the `resolveCategoryEscalationPolicy` shape). The sweep's chain precedence becomes **category policy > default policy > org fallback**, but the default-policy tier applies **only when `oncall_source = 'landfall'`**. A PagerDuty org is byte-identical (SC-004). For a native org the chain is built before the outstanding gate: a cheap DB read, done once per tenant per tick (finding 12). |
| 2 | Level 1 is paged twice | For a native chain, the sweep treats level 1 as attempted when the current round's roster `escalationPolicyRef` equals the chain's `policyRef` and its initial pages were sent (`sentAtByResponder`). The initial-page wait (the `attemptedLevels.length === 0` branch) is step 1's `waitMinutes`. So step 2 is paged after step 1's wait (the spec's US3 test holds). |
| 3 | Renumbering breaks level identity | Native chains use stable level numbers, `repeatIndex * steps.length + stepIndex + 1`. `buildEscalationChain` does not renumber a chain marked `stableLevels: true`. A skipped step stays in the chain as `{level, responders: [], skipped: {reason: 'nobody-on-call', scheduleIds}}`. When the sweep reaches it, it appends a new `oncall.escalation.skipped {level, chainId, reason, scheduleIds}` event, which `attemptedEscalationLevels` counts as attempted, then moves on in the same tick. `usableLevels` carries `waitMinutes`. The room renderer adds a line for `oncall.escalation.skipped`. |
| 4 | A native org cannot start a round | `OnCallService.resolveOnCall` falls back to `port.defaultEscalationPolicyIds()` when the body has no query, **only when `oncall_source = 'landfall'`**. A PagerDuty org keeps its `lookup-failed`. |
| 5 | Standing-approval versioning | `EscalationConfig` gains an optional `nativePolicyFingerprint`, filled by `EscalationConfigService.getByTenantId` via Prisma from the source columns and the default policy row: a sha256 of its steps, waits, repeat and the source. `escalationPolicyVersionOf` includes it when present, so PagerDuty versions are unchanged. The FR-016 comment in `escalation-approval.ts` is amended. **Consequence, now in spec.md**: editing the default policy or switching the source invalidates the standing approval, and automatic escalation stops (recorded as `refused: approval-version-mismatch`) until an admin re-grants. So the On-call tab shows the approval status with Grant and Revoke for admins (`escalation-approval.controller.ts` routes). |
| 6 | Port current/next churn | The port returns **unmerged per-shift** entries: current is the shift containing now, and next is the following shift even when it is the same user (PagerDuty parity, `pagerduty-adapter.ts:345-362`), within a 14-day horizon. `endsAt` is the real shift boundary, so `sameScheduleAnswer` and `handoffIdempotencyKey` stay stable. Merging is only for the UI shifts list. A one-person rotation records an Alice to Alice handoff, exactly as PagerDuty does today; the handoff brief already skips same-person handoffs. |
| 7 | Precedence and layer identity | PUT `/layers` takes the full ordered set with optional client `id`s. Existing ids are kept, new rows get ids, and missing rows are deleted. The service sets `precedence = layers.length - index`, so the first is highest, and GET returns that order. Editing members, start or handoff re-maps rotation from the anchor (shift n = members[n mod len]), so who is on call can change on save. The editor warns before saving. |
| 8 | Engine edge cases | `hours` shifts are absolute durations (PagerDuty parity); daily and weekly shifts keep local wall time. A nonexistent spring-forward handoff resolves to the next valid local time, and an ambiguous fall-back one to its first occurrence (luxon default, tested). A restriction window that wraps midnight belongs to the weekday its `from` falls on. Overrides are stored as UTC instants; the UI converts from the schedule zone. |
| 9 | luxon packaging | Declare `luxon` in `apps/core-api/package.json` and in the libs that need it, and verify that `dist/apps/core-api/package.json` lists it after `nx build core-api` (the 2026-09-08 lesson). Confirm `libs/oncall` is not bundled into web or edge through `libs/mcp-gateway`; if it is, put the engine behind a separate entry that only core-api imports. Assert at startup that `Intl.supportedValuesOf` exists. |
| 10 | Authorization | Controller class-level `@RequirePermission('admin', organization)`, with per-method `member` on reads and override create/delete. The self check happens in the handler: `body.userId === sub`, and delete is allowed when `createdBy === sub` or `isOrgAdmin`. Guests have no route here (no `:incidentId`), so they fail the member check. Tested. |
| 11 | Provider registration | `native` is registered unconditionally in `onCallProviders()` and is never a process default; the `ONCALL_PROVIDER` enum is unchanged. Module direction: IntegrationsModule depends on NativeOnCallModule, which depends on Persistence only. `onCallProviderFor` reads `oncallSource`, and `'landfall'` overrides the derived choice. The org row is read once per sweep tenant. |
| 12 | Sweep cost | The native default chain is built once per tenant per tick with one `nowMs` and passed into `sweepIncident`. Stated budget: at most (1 policy + N target schedules + their users) reads per tenant per tick. |
| 13 | UI placement | Add an `oncall` **tab** in `OrgDashboardPage` (the `resources` precedent); there is no new route. Members see it for overrides, and admin-only sections are hidden for non-admins. Edge gets it through `OrgDashboardPage`. Layer reordering uses up/down buttons, so no `@dnd-kit` is added to org-ui. Every api function gets a proxy allow-list row. |
| 14 | Confirmations | Native user ids strengthen ack and presence matching. The provider fills `email` and `name` from `users`. Schedule targets set `scheduleIds`, so the handoff sweep's `scheduleRef` works. Migration `0078`. Member arrays use `String[] @db.Uuid`. There is no FK from `organizations.oncall_default_policy_id`. |
| 15 | Handoff sweep discovery | The integration spec exercises `sweep()` end to end (not only `sweepOrg`) under the app role, to settle the bare `organization.findMany()` question. If it returns nothing under RLS, fix it with the existing SECURITY DEFINER tenant-enumerator pattern. |
| 16 | Source switch mid-incident | A new chain identity starts at level 1, and the old roster stands until re-resolved. Added to the spec's edge cases. |
| 17 | Docs, plan, conformance | The docs page has no screenshot frames until real captures exist (the prerender gate). Mark PRODUCT_PLAN §12 decided for on-call scheduling. Run `runOnCallProviderConformance` on the native provider, configured and unconfigured. No new constitution entry is needed: pages stay per-message approved, and escalation stays under the 056 standing approval, whose version now covers native policy content. |
