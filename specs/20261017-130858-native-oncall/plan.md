# Implementation Plan: Native On-Call (Schedules and Escalation Policies)

**Branch**: `20261017-130858-native-oncall` | **Date**: 2026-10-17 | **Spec**: [spec.md](./spec.md)

## Summary

The feature adds a **native `OnCallProvider`**: Landfall's own implementation of the existing per-tenant on-call port, reading schedules and escalation policies from four new tenant-RLS tables (migration `0079`).

- A pure, timezone-correct **schedule engine** in `libs/oncall` (`native-schedule.ts`, using `luxon`) answers who is on call at a moment and lists shifts and gaps for a window, from layers, restriction windows and overrides.
- The provider maps policies to the port's levels:
  - a schedule target resolves to its current on-call person at read time;
  - each level carries its own `waitMinutes`;
  - repeat is unrolled into levels;
  - skipped steps are reported.
- The **existing escalation sweep** gains, for native orgs only, a default-policy chain tier with stable level numbers, per-step waits and recorded skips (research review table #1 to #3). PagerDuty orgs are unchanged.
- An **org setting** (`organizations.oncall_source`, `oncall_default_policy_id`) selects the native provider in `tenantOnCallProviderId`. Everything downstream works unchanged:
  - paging, ack and the escalation sweep;
  - the handoff sweep, which calls `readSchedules` on the native provider;
  - the handoff brief.
- **Admin CRUD** lives in a new `NativeOnCallModule` with audit records.
- **UI**: an org-ui "On-call" page (schedules, shifts list, overrides, policies, source).
- **Docs**: a guide page.

## Technical Context

**Language/Version**: TypeScript 5, Node 20, React 18
**Primary Dependencies**: existing core-api, `@landfall/oncall`, `@landfall/integrations` (`OnCallProvider` port), `AuditService`. **New: `luxon` + `@types/luxon`** for IANA time-zone and DST arithmetic (research R2).
**Storage**: migration `0079_native_oncall`: `oncall_schedules`, `oncall_layers`, `oncall_overrides`, `oncall_escalation_policies`, all with FORCE RLS; plus two nullable `organizations` columns.
**Testing**:
- Jest unit tests for the engine: a reference table, DST in three zones, restrictions, overrides, precedence and gaps.
- Provider and sweep unit tests.
- A Testcontainers integration spec (CRUD, isolation, source switch, end-to-end page/escalate/handoff with the native provider).
- RTL tests for the page.

**Project Type**: monorepo web service + SPA.
**Performance Goals**: who-is-on-call computed in under 5 ms for a schedule with 5 layers and 50 overrides. A 90-day shift list in under 50 ms.
**Constraints**: no new delivery channel and no automatic paging (FR-015). Org-scoped (FR-014).
**Scale/Scope**: up to 50 schedules and 50 policies per org; 10 steps × 10 targets.

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS with recorded decision | On-call scheduling is product capability the operator chose to own (2026-10-17, resolving #232 and PRODUCT_PLAN §12). Options evaluated (research R1): keep PagerDuty-only (the status quo, which leaves non-PD orgs with nothing); Opsgenie (end of sale, support ends April 2027); Grafana OnCall OSS (archived 2026, read-only); incident.io / Rootly (paid SaaS, same position as PD). Timezone math is adopted, not built: `luxon` (R2). The port, sweeps, ack, comms gate and handoff are all reused. |
| II. Security & tenant isolation | PASS | Four new tables with FORCE RLS and a `tenant_isolation` policy, read inside `withTenant` with an explicit tenant filter. Admin routes use `@RequirePermission('admin', organization)`; member reads and self-overrides use `member`. Members are validated as active org members. Display names only in paging copy. |
| III. Stateless & N-up safe | PASS | No new timers. The engine is pure and computed on read. The escalation and handoff sweeps keep their existing distributed locks and timeline-derived state. Edits are plain row writes with no in-process state. |
| IV. Event-sourced truth & provenance | PASS | Configuration (schedules, policies) is org configuration, like the existing `escalation_fallback_responders`, not incident state. It is stored as rows with `AuditService` records for every change (FR-007). Incident-side facts stay timeline events (`oncall.schedule.resolved`, `oncall.handoff.occurred`, `oncall.escalation.paged`), whose payloads now name the native provider and policy as provenance. |
| V. Suggest only, one approval | PASS | No new outbound path. Initial pages stay per-message human-approved, and escalation pages stay under the existing standing approval (`OnCallEscalationApproval`). FR-015 forbids auto-paging from alerts in this slice; that is a later slice needing its own constitution entry. Note: the standing approval is versioned to `escalationPolicyVersionOf(config)`. Research R5 decides whether a native policy change must invalidate it. |
| VI. Monorepo & NestJS | PASS | `libs/oncall` (engine), `libs/integrations` (port field), `apps/core-api/src/native-oncall` (module), `libs/persistence`, `libs/org-ui`, `apps/docs`. |
| VII. Spec-driven, test-backed | PASS (planned) | Contracts in `contracts/`. A reference-table engine test. The integration spec covers the end-to-end path. |

**Integration Definition of Done**: N/A. This is native capability, not an external integration.

**Mandatory senior design review**: run 2026-10-17, 17 findings (6 MUST-FIX), all resolved. The table in research.md is binding over R3 to R8. Key changes: the sweep gains a native-only default-policy chain tier, stable level numbers with a recorded `oncall.escalation.skipped`, the step-1 attempted rule, a native-only `resolveOnCall` default, the approval fingerprint plus a grant UI, unmerged per-shift port answers, an On-call tab rather than a route, and up/down reordering with no `@dnd-kit`.

## Project Structure

```text
libs/oncall/src/native-schedule.ts        NEW pure engine (luxon): whoIsOnCall(schedule, at), shifts(schedule, from, to), gaps
libs/oncall/src/native-policy.ts          NEW pure: expandPolicy(policy, resolveTarget, at) → levels (waitMinutes, skipped steps, repeat unrolled)
libs/oncall/src/types.ts                  EscalationLevel.waitMinutes?; EscalationChain carries per-level wait + skippedSteps
libs/oncall/src/escalation.ts             buildEscalationChain passes waitMinutes/skips through
libs/oncall/test/native-schedule.spec.ts  reference table incl. DST (Europe/London, America/New_York, Asia/Jerusalem)
libs/integrations/src/oncall-types.ts     PdEscalationLevel.waitMinutes?, skippedSteps?
libs/persistence/prisma/schema.prisma + migrations/0079_native_oncall/migration.sql
apps/core-api/src/native-oncall/
  native-oncall.module.ts
  native-oncall.service.ts        CRUD + validation + audit
  native-oncall.controller.ts     routes (contracts/http.md)
  native-oncall-provider.ts       OnCallProvider over the tables + engine
apps/core-api/src/integrations/integrations.service.ts   onCallProviders() registers native; tenantOnCallProviderId honours oncall_source
apps/core-api/src/oncall/escalation-sweep.service.ts      level.waitMinutes ?? config.timeoutMinutes; skipped-step note
libs/org-ui/src/api/oncall.ts (+ proxy-allowlist rows)
libs/org-ui/src/features/oncall/* as an `oncall` tab in OrgDashboardPage (schedules, layer editor, shifts list, overrides, policies, source, standing-approval status with grant and revoke)
apps/docs/src/pages/oncall/NativeOnCall.tsx (+ nav, App route)
```

## Complexity Tracking

| Choice | Why | Simpler alternative rejected |
|---|---|---|
| A new dependency, `luxon` | Correct IANA zone and DST shift arithmetic is easy to get subtly wrong by hand, and on-call correctness is the product. | Hand-rolled `Intl` math: error-prone at DST edges. The `Temporal` polyfill: heavier and less settled. |
| Repeat unrolled into levels | Keeps the existing sweep's level-by-level logic unchanged. | Teaching the sweep about cycles: more change to a shipped, safety-relevant path. |
