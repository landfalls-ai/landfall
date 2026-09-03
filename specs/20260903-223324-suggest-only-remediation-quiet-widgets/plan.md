# Implementation Plan: Suggest-Only Remediation and a Quiet Widget Indicator

**Branch**: `20260903-223324-suggest-only-remediation-quiet-widgets` | **Date**: 2026-09-03 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/20260903-223324-suggest-only-remediation-quiet-widgets/spec.md`

## Summary

Landfall stops approving and running remediations: the approve and execute lane (feature 007's
executor, 027's dual-track approvals, 102's approval analytics) is removed end to end, and a
remediation becomes a suggestion that a human applies outside Landfall and records on the
Remediation canvas widget. At the same time the war room chat stops rendering per-widget build
rows and shows one derived indicator line instead. Both changes are read-side projections over the
unchanged event-sourced timeline, plus a server-side removal of write paths and a rewording of
every surface that still describes approval. Research is in [research.md](research.md); the
inventory there was verified against the source, not against older specs.

## Technical Context

**Language/Version**: TypeScript 5.6 on Node 22 (pnpm + Nx monorepo); the CLI follow-up is Go, in another repository (R8)
**Primary Dependencies**: NestJS (core-api), React + Vite (`apps/web`, `apps/docs`), `@tanstack/react-query`, zustand store in `libs/warroom-ui`, zod contracts in `libs/contracts`
**Storage**: Postgres event store (incident timeline); no schema change; NATS bus for the demo reactor
**Testing**: Jest (unit, structural, and Testcontainers integration under `apps/core-api/test/integration`), Playwright e2e in `apps/web/test/e2e`, the local investigation harness (`diagnosis-agent:local-harness`)
**Target Platform**: web SPA + Node services on Fly/AWS dev; Edge panel host shares `libs/warroom-ui`
**Project Type**: monorepo web application (services under `apps/`, shared code under `libs/`)
**Performance Goals**: none new; the chat renders fewer rows, the indicator is O(events) derived once per render like the existing projections
**Constraints**: old timelines must keep parsing (event types stay in contracts); the released CLI must get a clear refusal, not a bare 404; the comms approval gate (stakeholder drafts) is untouched
**Scale/Scope**: about 30 source files across `libs/warroom-ui`, `libs/remediation`, `libs/dual-track`, `libs/scribe`, `libs/mcp-gateway`, `libs/diagnosis-agent`, `apps/core-api`, `apps/web`, `apps/docs`, plus the constitution and three product documents

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy over build, CNCF first**: PASS. Nothing is built; an executor and two adapters are
  deleted. No new dependency (`@landfall/dual-track` is an existing workspace library).
- **II. Security and multi-tenant isolation**: PASS. The two retired routes keep
  `SessionAuthGuard` + `PoliciesGuard` and answer 410 without touching data; the
  applied-externally record stays human-only via `HUMAN_ONLY_EVENT_TYPES`; tenant scoping of
  every read is unchanged. The `apps/core-api/src/edge` boundary test (T117) is tightened, not
  loosened.
- **III. Scale from day one**: PASS. Read-side projections only; the demo reactor keeps its bus
  subscription and changes the event it listens for.
- **IV. Event-sourced truth**: PASS. No event is deleted or rewritten; two are no longer produced;
  one reducer case is added; every new view (suggestion line, indicator, widget footer, ledger
  state) is derived from the timeline.
- **V. Human-in-the-loop**: **amended by this feature** (research R7). v1.5.0 reads "approval
  gate with a dry-run preview before execution"; the product now records suggestions and a human's
  applied-externally statement and never runs a change, which is a stricter posture (no execution
  at all) rather than a weaker one. The amendment to v2.0.0 is the first task so every later task
  is checked against the amended text. The comms approval gate is explicitly retained.
- **VI. Monorepo and NestJS discipline**: PASS. Guards, existing append route, existing store and
  projections; no new service or module.
- **VII. Spec-driven, test-backed delivery**: PASS. Each functional requirement maps to a unit,
  structural, or integration test in [quickstart.md](quickstart.md); the harness walkthrough covers
  SC-001 and SC-004.
- **Integration definition-of-done (v1.2.0 rule)**: not triggered; no integration is added or
  changed. The docs site still changes because existing pages describe the removed lane (FR-018).

**Post-design re-check (after Phase 1)**: unchanged; the design added no new write path, no new
endpoint, and no new event type.

## Project Structure

### Documentation (this feature)

```text
specs/20260903-223324-suggest-only-remediation-quiet-widgets/
├── spec.md
├── plan.md              # this file
├── research.md          # R1–R9: verified inventory and decisions
├── data-model.md        # suggestion, applied-externally record, indicator, ledger, connector view
├── quickstart.md        # how to verify, unit → integration → harness → app.landfalls.ai
├── contracts/
│   ├── chat-feed.md     # which events render, indicator wording, removed props
│   └── remediation-api.md # 410 routes, unchanged propose/list/tracks, applied-externally payload
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks output
```

### Source Code (repository root)

```text
.specify/memory/constitution.md                 # MODIFIED: Principle V → v2.0.0 (suggest only)
PRODUCT_PLAN.md, PROJECT_GOALS.md, CLAUDE.md    # MODIFIED: approval-gate wording

libs/remediation/src/
├── types.ts, events.ts, state-machine.ts       # MODIFIED: applied-externally status; approved/executed builders removed
└── guard.ts, adapter.ts, simulation-adapter.ts, aws-plan.ts, endpoint-guard.ts   # DELETED (executor core)
libs/dual-track/src/types.ts                    # MODIFIED: status union
libs/scribe/src/postmortem.ts, types.ts         # MODIFIED: applied-externally ledger state, display-name resolution
libs/mcp-gateway/src/types.ts                   # MODIFIED: PendingDecisionView values
libs/diagnosis-agent/src/system-prompt.mjs, tools.mjs   # MODIFIED: suggest wording
libs/incident-sim/src/assertions/a1-*, a3-*     # MODIFIED: header note only
libs/config/src/config.schema.ts, app-config.service.ts # MODIFIED: REMEDIATION_ALLOW_PROD removed
libs/contracts/src/dto/                         # UNCHANGED (event types stay)

libs/warroom-ui/src/
├── warroom/ChatStream.tsx                      # MODIFIED: allowlist, indicator, props removed
├── warroom/messageRenderers.tsx                # MODIFIED: suggestion lines; bubbles, chips, approve/run removed
├── warroom/WidgetBuildIndicator.tsx (+ .test)  # NEW: derived indicator
├── warroom/widgetBuild.ts (+ .test)            # NEW: deriveWidgetBuild(events, subTab)
├── warroom/RemediationFooter.tsx (+ .test)     # NEW: w-remediation card footer with the applied-externally control
├── warroom/CanvasPanel.tsx                     # MODIFIED: mounts the footer via widgetItem extra
├── warroom/RoomPanel.tsx                       # MODIFIED: props removed
├── warroom/remediationStatus.ts (+ .test)      # MODIFIED: keep deriveAppliedExternally; drop stage derivation
├── warroom/hooks/useRemediation.ts             # DELETED
├── warroom/warroom.css                         # MODIFIED: chip/dry-run/approval classes removed, indicator/suggestion/footer added
├── api/warroom.ts                              # MODIFIED: approveRemediation/executeRemediation removed
├── api/incidents.ts                            # MODIFIED: markAppliedExternally accepts remediationId
└── index.ts                                    # MODIFIED: exports

apps/web/src/pages/WarRoomPage.tsx              # MODIFIED: no useRemediation; onMarkApplied threaded to canvas
apps/web/src/pages/PostmortemPage.tsx           # MODIFIED: ledger labels/tones
apps/web/src/features/workflows/WorkflowSettings.tsx (+ .test)   # MODIFIED: copy
apps/web/test/e2e/                              # NEW: suggest-only walkthrough (SC-002), gated like governance.e2e

apps/core-api/src/
├── remediation/remediation.controller.ts       # MODIFIED: approve/execute → 410; override removed
├── remediation/remediation.service.ts          # MODIFIED: approve/execute/adapters/analytics removed
├── remediation/aws-remediation-adapter.ts      # DELETED
├── demo/demo-auto-archive.service.ts (+ spec)  # MODIFIED: reacts to remediation.applied-externally
├── diagnosis/status-widget.ts, chat-reaction.service.ts (+ spec), remediation-widget.ts   # MODIFIED: wording
├── workflows/workflow-step-runner.service.ts   # MODIFIED: suggestion text
├── mcp-gateway/incident-reader.ts (+ connector instructions)  # MODIFIED: suggested / outside-landfall
├── incidents/incidents.service.ts              # MODIFIED: analytics capture for applied-externally (FR-010, optional)
└── edge/proposals.structural.spec.ts           # MODIFIED: T117 asserts no approve/execute handler
apps/core-api/test/integration/{remediation,dual-track,mcp-connector}.integration-spec.ts   # MODIFIED

apps/docs/src/pages/GettingStarted.tsx, ClaudeCode.tsx, DocsIndex.tsx, integrations/ManagerConnector.tsx   # MODIFIED

external/landfall-cli                           # NOT in this repo: follow-up PR (research R8)
```

**Structure Decision**: existing monorepo layout; no new package. The three new files live in
`libs/warroom-ui` so the Edge panel host gets the same feed and footer as the web app. CLAUDE.md's
Active-plan pointer is updated only when the feature ships (standing rule), so the SPECKIT block
is not edited by this plan.

## Phase ordering for `/speckit-tasks`

1. **Governing text first**: constitution v2.0.0 amendment + PRODUCT_PLAN / PROJECT_GOALS /
   CLAUDE.md wording (research R7), so the rest of the work is checked against the amended rule.
2. **Pure libraries**: `libs/remediation` (status, builders, deleted executor core), `dual-track`
   status union, `scribe` ledger, `mcp-gateway` types, `diagnosis-agent` prompt and tool text.
3. **Server**: controller 410s, service trimmed, adapters and config removed, demo reactor,
   wording in status widget / chat reaction / workflow step / connector reader, structural spec,
   integration specs.
4. **Client, user story 2 (indicator)**: `deriveWidgetBuild`, `WidgetBuildIndicator`, allowlist
   change for widget events, CSS, tests. Independently shippable.
5. **Client, user story 1 (suggest-only)**: suggestion lines, bubble/chip/approve removal,
   `RemediationFooter` on the canvas card, `WarRoomPage` wiring, `RoomPanel` props, CSS, tests.
6. **Documentation and walkthrough**: docs pages, workflow settings copy, e2e walkthrough,
   quickstart run on app.landfalls.ai after merge.

## Complexity Tracking

No constitution violations to justify. The one non-obvious choice, keeping two routes alive to
answer 410 instead of deleting them, is recorded in research R2 (installed CLI binaries).
