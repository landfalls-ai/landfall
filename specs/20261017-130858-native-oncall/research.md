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

Not yet run.
