# Tasks: Business impact v2

Legend: `[x]` done, `[ ]` not done. One PR per slice.

## Slice 1: levels, impact windows, recovery clock (Story 1)

- [x] T001 Pure folds: level on reports, `projectImpactWindows`, `rollUpLevel` in `libs/architecture-map/src/impact-reports.ts`, tests in `libs/architecture-map/test/impact-levels.spec.ts`
- [x] T002 Traversal: `level`, `impactWindow`, `recovery`, `recoveryClock`, worst-first ranking in `libs/architecture-map/src/impact.ts`; v1 key shape unchanged for v1 inputs; structure test updated to allow formatting a given time while still forbidding clock reads
- [x] T003 Brief: level words, "Working again" sentence, absolute timing fields in `libs/mcp-gateway/src/brief.ts` + `types.ts`; tests in `libs/mcp-gateway/test/brief-business-impact.spec.ts`
- [x] T004 API: optional `level` on `POST .../process-impact`, same-level no-op, `myLevels` on the GET, `asOf` only on the room route (`apps/core-api/src/business-impact/*`); service tests
- [x] T005 Room panel: level buttons, Working again, Withdraw, timing line (`libs/warroom-ui/src/warroom/BusinessImpactPanelBody.tsx`, `api/businessImpact.ts`, `hooks/useBusinessImpact.ts`); panel tests
- [x] T006 Integration (real Postgres): level, real event-time window, 30-minute RTO clock, restored closes the window, invalid level 400 (`apps/core-api/test/integration/business-impact.integration-spec.ts`)
- [x] T007 Docs page section and screenshots

## Slice 2: SLO evidence (Story 2)

- [ ] T010 Binding storage (process to SLO, authoritative flag), admin routes, catalog UI
- [ ] T011 Evidence rule from `libs/slo` fast-burn during the incident window; evidence kind `slo-burn`
- [ ] T012 Brief and panel show the SLO evidence; established only when authoritative

## Slice 3: postmortem business section and calibration (Story 3)

- [ ] T020 Postmortem Business impact section from the same projections
- [ ] T021 Per-link outcome counters and the unmapped-impact insight
- [ ] T022 Review proposals for links predicted but never hurt; never auto-delete

## Slice 4: catalog checks (Story 4)

- [ ] T030 RTO-shorter-than-dependency and tier-band warnings for administrators

## Slice 5: business status view (Story 5)

- [ ] T040 Read-only cross-incident aggregate route and page

## Slice 6: subscriptions (Story 6)

- [ ] T050 Blocked on the operator's answer: does an admin-approved rule count as human approval to send?
