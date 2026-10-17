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

- [x] T010 Binding storage (migration `0080_business_process_slo_bindings`, FORCE RLS), admin `PUT`/`DELETE .../processes/:id/slos/:sloId`, catalog UI "Measured by SLO", Edge allow-list rows
- [x] T011 Evidence rule: the SLO evaluator tells `BusinessImpactService.onSloEvaluated` after each evaluation; a fast burn (14.4x fast / 6x slow) appends one server-only `process.slo_burn_observed` per (process, SLO) to each of the 25 newest open incidents that reach the process (`libs/architecture-map/src/slo-evidence.ts`)
- [x] T012 Brief and panel show the SLO evidence; established only when the binding was authoritative at the time; integration spec proves binding, the once-only append, the forge refusal and 0080's RLS

## Slice 3: postmortem business section and calibration (Story 3)

- [x] T020 Postmortem Business impact section: `recordSection` from the same projections (peak level, duration, recovery outcome, evidence), handed to the pure scribe fold by `ScribeService`; markdown export and the postmortem page render it
- [x] T021 Unmapped impact: a member can report a catalog process no link reaches ("Something else affected?"); the traversal keeps it as an entry with `mapped: false`; calibration counts predicted-not-hurt, hurt-mapped and hurt-unmapped per process over the 30 most recent closed incidents (`GET .../process-calibration`)
- [x] T022 Review suggestions on the catalog row: `soft-dependency` (at risk 3+ times, never hurt) and `missing-link` (hurt without a link); nothing is changed automatically
- Calibration is computed on demand against the CURRENT catalog (recorded decision): no new storage, at the cost of up to 30 timeline reads per catalog view, cached client-side for five minutes

## Slice 4: catalog checks (Story 4)

- [x] T030 Catalog findings per process (`libs/architecture-map/src/catalog-checks.ts`): no links, unconfirmed links, no owner, no recovery target, recovery target past its tier band (ServiceNow BCM's example bands, upper bound only); a health line and per-row notes for administrators
- [ ] T031 RTO shorter than a dependency's own RTO: deferred, because technical elements carry no recovery target today (would need one on the map; recorded follow-up)

## Slice 5: business status view (Story 5)

- [x] T040 `GET .../architecture-map/business-status` (member read, the 25 newest open incidents, same projection as the room) and the "Right now" card at the top of the Business tab, worst first, linking to each room by its human id

## Slice 6: subscriptions (Story 6)

- [x] T050 Operator answered 2026-10-17: "Send automatically". Constitution v2.3.3 records the second named rule, `business-impact-update`, beside `catch-up-brief`; `libs/comms` accepts exactly `SYSTEM_SEND_RULES`, never on a paging or work-tracker channel
- [x] T051 Subscriptions (migration `0082_business_process_subscriptions`, FORCE RLS): admin `POST`/`DELETE .../processes/:id/subscriptions`, channel validated (no whitespace, 1 to 200 characters, never human-only), "Send updates" on the Business tab, Edge allow-list rows
- [x] T052 Automatic updates: after a member report or an SLO burn, each established, observed process with subscribers gets ONE fixed-template message per state (level, or working again) per channel (`libs/architecture-map/src/business-updates.ts`), drafted at most once (`draftOnce`), approved under the rule, and sent through the comms gate; at-risk and unconfirmed entries never send

## Accuracy follow-ups (delivered with slice 6 still blocked)

- [x] T060 The triggering alert's resource (`incident.triggered` entity) reaches the map like a canvas entity (`libs/architecture-map/src/incident-inputs.ts`). Findings with a typed resource were considered and deferred: reading them needs the admission chokepoint (vetting), which would pull a dependency ring into the business-impact module.
- [x] T061 Backdated start: optional `startedAt` on a report (not in the future, at most a day before the incident opened, else 400); the window and so the recovery clock move earlier, never later; "It started earlier" control in the room; the record gains "noticed N min after it began" (Datadog's time to detect)
- [x] T062 The manager brief's Business impact section proven through the connector's real reader (`McpIncidentReader.managerBrief`) against real Postgres: established entry with level and start in the section and in the forwardable paragraph, at-risk entry only as a working theory. The OAuth handshake itself is still not exercised here (the connector spec covers it without the flag).
- [x] T063 Manager connector tool `get_business_status` (read-only, organization-wide grants only, listed and dispatched only while business impact is on; kept out of `READ_TOOLS` so the always-on catalog and the connector spec's exact 17-tool list are unchanged). Pure `buildBusinessStatusView` in `libs/mcp-gateway/src/brief.ts`: fixed templates, confidence labels, human incident ids only.
