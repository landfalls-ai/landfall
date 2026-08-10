# Implementation Plan: Per-Capability Egress Consent

**Branch**: `089-per-capability-egress-consent` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/089-per-capability-egress-consent/spec.md` (GitHub issue landfalls-ai/landfall#302, Epic #300)

## Summary

Today one boolean (`EGRESS_FLAG_ID`'s `nonSecrets.realEgressEnabled`, read/written by
`IntegrationsService.getEgressStatus`/`setRealEgress`) gates three unrelated behaviors across
three services: stakeholder comms sends (`comms.service.ts:61`), on-call paging's real-vs-
simulated Slack DM resolution (`oncall.service.ts:150`, `mapResponders`), and the incident
channel mirror (`oncall.service.ts:333` `ensureChannel` + `channel-mirror.service.ts:127`
refresh). Arming any one of these today silently arms all three.

The fix widens the SAME marker row's `nonSecrets` JSON blob (feature 041's `integration_configs`
table, zero schema change) to carry three independent consent booleans instead of one, adds a
new capability-scoped write route (`PUT /o/:slug/oncall/egress/:capability`) alongside the
existing bulk route (kept for back-compat), and migrates each of the four call sites to check
its own capability instead of the shared flag. **Provider eligibility itself is untouched** —
each capability keeps whatever eligibility signal its call site already uses today (`slackConfigured`
for all three, since none of the three call sites' actual implementations talk to a non-Slack
provider yet); this story is purely about the consent axis, not the eligibility axis (that is
story #301's separately-scoped territory, verified by reading both issue bodies).

## Technical Context

**Language/Version**: TypeScript (NestJS backend), matching `apps/core-api`
**Primary Dependencies**: None new — reuses the existing `ConfigStore` port and
  `IntegrationsService`/`OnCallEgressController`
**Storage**: PostgreSQL via the existing `ConfigStore` (feature 041's `integration_configs`
  table) — the same `EGRESS_FLAG_ID = 'oncall-egress'` marker row, widened `nonSecrets` shape
  only. Zero migration.
**Testing**: Jest unit tests (`integrations.service.spec.ts`) + Testcontainers integration
  (`oncall-egress-mode.integration-spec.ts`, kept as a back-compat regression gate, plus a new
  `oncall-egress-capabilities.integration-spec.ts` proving the three-way separation end to end)
**Target Platform**: `apps/core-api` (NestJS), existing deployment path
**Project Type**: Web service (monorepo `apps/core-api`) — backend-only change
**Performance Goals**: No new I/O — still exactly one `store.list()`/`store.save()` per read/write,
  same as today
**Constraints**: FR-007 (no new table/migration — same marker row); FR-008 (no new secret-backend
  dependency); FR-011 (bulk-set stays the one way to set all three; per-capability-set stays the
  one way to set one — never two ways to reach the same state)
**Scale/Scope**: `IntegrationsService` (marker-row read/write + two new methods), `OnCallEgressController`
  (one new route), four call-site migrations (`comms.service.ts`, `oncall.service.ts` ×2,
  `channel-mirror.service.ts`) — zero new files outside tests

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: N/A — no new infrastructure; reuses the existing `ConfigStore`
  marker-row pattern and the existing `AuditInterceptor`'s URL-based attribution (no new audit
  plumbing needed — see research.md R2). **PASS**
- **II. Security & Multi-Tenant Isolation First**: All reads/writes stay scoped to `store.list(tenantId)`/
  `store.save(tenantId, ...)`, the same tenant-scoped calls used today. The new route is guarded
  by the same `SessionAuthGuard` + `PoliciesGuard` + admin `RequirePermission` as the existing
  route. Fail-closed direction preserved (FR-009). **PASS**
- **III. Built for Scale & Statelessness**: No new state beyond one wider JSON blob in an
  existing row; no new I/O. **PASS**
- **IV. Event-Sourced Truth & Immutable Auditability**: No incident timeline event involved (this
  is org-level configuration, not incident state, matching the existing marker row's own nature).
  Audit trail requirement (FR-010) satisfied via the existing `AuditInterceptor`'s per-request URL
  attribution — no new audit code (research.md R2). **PASS**
- **V. Human-in-the-Loop for State-Changing Actions**: N/A — this story does not add or change any
  state-changing *action on tenant incident data*; it changes which providers/capabilities an
  already-admin-gated, already-audited setting arms. The dry-run/approval gates each capability's
  actual send path already goes through (feature 009's comms approval gate,
  `ChannelMirrorService`'s draft-through-approval note) are untouched. **PASS**
- **VI. Monorepo & Framework Discipline**: Change stays inside `apps/core-api`; no new module. **PASS**
- **VII. Spec-Driven, Test-Backed Delivery**: FR-006/SC-004 make the existing
  `oncall-egress-mode.integration-spec.ts` a hard regression gate; new tests cover FR-001–FR-005,
  FR-009–FR-012 and SC-001–SC-006. **PASS**
- **Integration documentation (v1.1.0)**: N/A — no new externally-facing integration/provider;
  this changes an internal consent model for an already-shipped, already-documented setting.

**Result**: PASS, no deviations. No Complexity Tracking entries needed.

## Project Structure

### Documentation (this feature)

```text
specs/089-per-capability-egress-consent/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output
└── tasks.md              # Phase 2 output (/speckit-tasks — not created by this command)
```

### Source Code (repository root)

```text
apps/core-api/src/integrations/
├── integrations.service.ts        # MODIFIED — capability-shaped consent read/write, two new
│                                     methods (isRealEgressFor, setEgressCapability), EgressStatus
│                                     gains `capabilities`
└── integrations.service.spec.ts   # NEW/EXTENDED — unit coverage

apps/core-api/src/oncall/
├── oncall-egress.controller.ts    # MODIFIED — new PUT /o/:slug/oncall/egress/:capability route
├── oncall.service.ts              # MODIFIED — mapResponders + ensureChannel call sites migrate
│                                     to isRealEgressFor('paging'/'channelMirror')
└── channel-mirror.service.ts      # MODIFIED — refresh call site migrates to
                                      isRealEgressFor('channelMirror')

apps/core-api/src/comms/
└── comms.service.ts               # MODIFIED — adaptersFor migrates to isRealEgressFor('comms')

apps/core-api/test/integration/
├── oncall-egress-mode.integration-spec.ts        # UNCHANGED — back-compat regression gate
└── oncall-egress-capabilities.integration-spec.ts # NEW — three-way separation, end to end
```

**Structure Decision**: Single-service change confined to `apps/core-api/src/integrations/`,
`apps/core-api/src/oncall/`, and `apps/core-api/src/comms/` — the same four files story #301's own
plan already names as the "four call sites," now each migrated a second time (capability-scoped
consent on top of whatever eligibility check already exists). No new project, app, or library.

## Complexity Tracking

*No violations — table intentionally omitted.*
