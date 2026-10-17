# Implementation Plan: Business-process impact mapping

**Branch**: `20261017-business-process-impact` | **Date**: 2026-10-17 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20261017-business-process-impact/spec.md`

## Summary

Add business processes to the existing architecture map as a new element kind, linked to technical resources with the existing `depends_on` relationship. During an incident, a pure, bounded, model-free function walks those links in reverse from the incident's technical elements and returns the affected processes, each labeled `observed` or `at-risk` with a why-path. The result feeds a Business impact section in the manager brief (absent input leaves the brief byte-identical) and a new room widget. The forwardable stakeholder paragraph carries only established, observed processes. The catalog is seeded from uploaded business documents, a fixed questionnaire, and customer-impact statements found by the existing learning pass; inferred items stay working theories until an administrator confirms them. One new timeline event, `process.impact_reported`, gives members a durable way to say a process is affected. Everything ships behind `BUSINESS_IMPACT_ENABLED`, default off. Post-incident calibration, the recovery-time clock, external signals and catalog import are follow-ups (spec, "Follow-up stories").

## Technical Context

**Language/Version**: TypeScript (Node, NestJS), per repo
**Primary Dependencies**: none new. Reuses `@landfall/architecture-map`, `@landfall/org-memory`, `@landfall/mcp-gateway`, `@landfall/auth`, Prisma
**Storage**: PostgreSQL. One new table (`business_process_profiles`, migration `0077`); processes and links live in the existing architecture tables
**Testing**: Jest unit tests for the pure traversal and brief projection (no infrastructure); Testcontainers integration spec for tenancy, RLS, extraction and the brief; web tests with the existing warroom-ui harness
**Target Platform**: core-api service, warroom-ui React widget
**Project Type**: monorepo (libs + apps)
**Performance Goals**: section computed with the rest of the brief; 200 processes and a few thousand links resolve in milliseconds (two queries plus in-memory traversal)
**Constraints**: no model in the impact projection (byte-identical output); stateless, no in-process cache; bounded output (25 processes, depth 6); default-off flag
**Scale/Scope**: catalogs of tens to low hundreds of processes per organization

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | No new infrastructure or dependency. Extends `libs/architecture-map`, the existing extraction path and the brief. research.md R1 rejects a separate store. |
| II. Security & tenant isolation | PASS | New table copies migration `0059`'s `ENABLE`+`FORCE ROW LEVEL SECURITY` and `tenant_isolation` policy (R6). Catalog writes use the existing `PoliciesGuard` + `@RequirePermission` (R11). Quarantined content cannot reach the computation (R3). Free text passes the existing redactor. |
| III. Stateless & N-up safe | PASS | Computation is per request from two tenant-scoped queries; no cache, no in-process state, no new background job (the learning pass is the existing role-gated one). |
| IV. Event-sourced truth & provenance | PASS with one recorded exception | Map and profile changes append `architecture_events`; the profile table is a rebuildable projection. One new timeline event type, see Complexity Tracking. |
| V. Suggest only, one approval | PASS | No outbound message and no state-changing action. FR-019 forbids notifying owners. |
| VI. Monorepo & NestJS | PASS | All code in `libs/architecture-map`, `libs/mcp-gateway`, `libs/org-memory`, `libs/warroom-ui`, `apps/core-api`. |
| VII. Spec-driven, test-backed | PASS (planned) | Contracts in `contracts/`; determinism, adversarial and tenancy tests listed in quickstart.md. |

Integration Definition of Done: not applicable. This adds no telemetry source, cloud account, comms, auth or source-control integration.

**Post-design re-check**: unchanged. The design added no dependency, no background path and no outbound surface.

## Project Structure

### Documentation (this feature)

```text
specs/20261017-business-process-impact/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/business-impact.md
├── checklists/requirements.md
└── tasks.md          (next: /speckit-tasks)
```

### Source Code (repository root)

```text
libs/architecture-map/src/
├── types.ts              # + 'business_process', + event 'element.profile_updated', + ProcessProfile, BusinessImpact* types
├── impact.ts             # NEW: pure bounded reverse traversal, labels, why-paths
├── policy.ts             # + 'business' domain
└── index.ts              # export impact
libs/architecture-map/test/impact.spec.ts      # NEW

libs/mcp-gateway/src/
├── types.ts              # + BusinessImpactInput, ManagerBriefView.businessImpact?
└── brief.ts              # + deterministic section + stakeholder sentence
libs/mcp-gateway/test/brief-business-impact.spec.ts   # NEW

libs/org-memory/src/learning.ts   # + optional processes[] in the learning draft (additive)

apps/core-api/src/architecture-map/
├── architecture-map.service.ts          # + computeBusinessImpact, profile, questionnaire, confirm
├── architecture-map.controller.ts       # + business routes (flagged)
├── postgres-architecture-map-store.ts   # + profile CRUD, process listing
└── postgres-architecture-relevance.ts   # filter business_process out of agent context
apps/core-api/src/mcp-gateway/incident-reader.ts   # pass businessImpact into the brief
apps/core-api/src/incidents/…                       # process.impact_reported append + projection
libs/persistence/prisma/migrations/0077_business_process_profiles/migration.sql
libs/persistence/prisma/schema.prisma               # + BusinessProcessProfile
libs/warroom-ui/src/…                               # w-business-impact widget + Report as affected
apps/core-api/test/integration/business-impact.integration-spec.ts   # NEW
```

**Structure Decision**: extend the existing libs and the architecture-map module; no new lib, no new app.

## Complexity Tracking

| Deviation | Why needed | Simpler alternative rejected because |
|---|---|---|
| One new incident timeline event type, `process.impact_reported` | A member's assertion that a process is affected needs a durable, attributed record, and it is the only evidence the deterministic brief can treat as established while the corroboration gate is off (its shipped default). It is also the ground truth the learning phase needs. | Putting it in chat text needs a string heuristic on a forwarded paragraph (false positives). Storing it only in the profile table loses the per-incident scope and the attribution. Feature 051 recorded the same kind of exception. |
