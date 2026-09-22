# Implementation Plan: War-Room Chat and Context Upgrade

**Branch**: `20260921-101054-war-room-chat-context` | **Date**: 2026-09-21 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/20260921-101054-war-room-chat-context/spec.md`

## Summary

Make the war room readable as one conversation among humans, Beacon, external agents and the
organization's memory, and let the room tell every agent what the incident is about. Every new
behaviour is a timeline event with a pure projection; four pieces of cross-incident state get one
migration (`0068_war_room_context`). The web chat is rebuilt around one row anatomy (left-aligned,
author by shape and hue, confidence ladder, citation chips, folded trace) and one live run row;
the composer gains mentions, replies, reactions, paste and pagination; Beacon replies only when
addressed or when a question goes unanswered; and context attachments, an org instructions
document, runbook links from the trigger, memory proposals, related-incident cards and change
cards reach the room and every agent's brief. Shipped in four independently mergeable phases
matching the four user stories.

## Technical Context

**Language/Version**: TypeScript 5 (NestJS 10 services, React 18 SPA), the diagnosis runner in
ESM JavaScript (`libs/diagnosis-agent/src/*.mjs`, Strands agent SDK)
**Primary Dependencies**: `marked` (already present; lexer only), zod, Socket.IO, TanStack Query,
Prisma, `@landfall/net-policy` `safeFetch`, `@landfall/org-memory` ports, `@landfall/signals`
GitHub plugin
**Storage**: PostgreSQL (timeline events; one migration adds `org_instruction_versions`,
`related_incident_judgments`, `org_memory_entries.expires_at`,
`organizations.chat_question_grace_ms`); Redis-backed `RoomStateService` for presence;
`ConfigStore` for repo-mapping status; object store for pasted artifacts
**Testing**: Jest (warroom-ui string-renders with `react-dom/server`, no jsdom; core-api unit
specs with hand-built fakes; Testcontainers integration suites run one at a time with the heap
flag); local harness and collab harness checks
**Target Platform**: the existing core-api / background-worker / realtime-gateway containers and
the web SPA; the Edge desktop app renders the same `libs/warroom-ui` and inherits the chat changes
**Project Type**: monorepo web service + SPA
**Performance Goals**: an attachment or reaction is visible to every participant within 5 s
(SC-004); sending a message in a 500-event room transfers under 10% of today's bytes (SC-006)
**Constraints**: no `innerHTML` anywhere in the chat; new background reactors are role-gated and
claim work at most once; no execute/approve surface; read-only viewers see rows, not controls
**Scale/Scope**: about 40 source files touched in `libs/warroom-ui`, 25 in `apps/core-api`, 6 in
`libs/context-frame`, 4 in `libs/diagnosis-agent`, 3 in `libs/contracts`, 3 in `libs/triggers`
providers, 2 docs pages; 12 new event types; 8 new routes

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | Markdown parsing is bought (`marked`, already a dependency of `apps/web` and `libs/warroom-ui`); only a ~150-line token walker is written because the repo's never-`innerHTML` invariant (`libs/warroom-ui/src/warroom/markdownToSafeHtml.ts:5-11`) rules out `dompurify`/`react-markdown` (research R2). Guarded fetch reuses `libs/net-policy/src/safe-fetch.ts:221`. Presence reuses `RoomStateService` and `publishPresenceUpdated` (`apps/core-api/src/realtime/realtime.publisher.ts:329-342`). Memory reuses `MemoryStore.createManual` (`libs/org-memory/src/ports.ts:75`). Nothing infra-shaped is built. |
| II. Security & tenant isolation | PASS | Every new route sits under the existing `SessionAuthGuard, PoliciesGuard` with `@RequirePermission('member'\|'admin', organization)` (pattern: `apps/core-api/src/organizations/governance-settings.controller.ts:21-23`). New tables get `tenant_id` and the `tenant_isolation` RLS policy (`ENABLE` + `FORCE`, `current_setting('app.tenant_id', true)::uuid` in `USING` and `WITH CHECK`, `GRANT … TO "landfall_app"`) like every tenant table (migration 0068). Attachment refs are validated server-side against the tenant's own repos, map elements, integrations, artifacts and incidents before append (data-model validation rules). Runbook fetch calls `resolveAndValidate(url, {allowInsecureHttp})` with the boolean from `AppConfigService.integrations.allowInsecureUrls` (clamped false in production, `app-config.service.ts:593-598`) and then `safeFetch` (`libs/net-policy/src/safe-fetch.ts:221`). Human-only event types are enforced at `incidents.controller.ts:115-117` via the widened `HUMAN_ONLY_EVENT_TYPES`. |
| III. Stateless & N-up safe | PASS | The three new reactors (`MemoryProposalService`, `RelatedIncidentsService`, `ChangeCardService`) gate on `runsBackgroundRole('reactors')` exactly like `chat-reaction.service.ts:89` and `org-memory-extraction.service.ts:87-102`; an unset `BACKGROUND_ROLES` means legacy in-process, so no new container may leave it unset (CLAUDE.md). Once-per-incident work uses the OCC claim-marker pattern the extraction listener uses (`org-memory-extraction.service.ts:118,180-202`): the marker event is appended at `expectedSeq`, a conflict re-reads and skips. The memory write is additionally idempotent through a unique index on `memory_proposal_decisions` and is folded on read because the `EventBus` subscription is deliver-new only. The grace-window reply decides after the wait through the existing at-most-once `agent.reaction` claim (`chat-reaction.service.ts:208-230`); a lost timer loses one optional reply, never correctness (research R7). Web presence lives in the shared `RoomStateService`, written through two member routes on `EdgeController` (research R1), not in any gateway process. |
| IV. Event-sourced truth & provenance | PASS | Twelve new event types (contracts/events.md), every UI state a pure projection (data-model.md). `org_instruction_versions` is append-only; `related_incident_judgments` is rebuildable from `related.judged`. Chips render the finding's existing `resource`/`codeRef`/`evidence[]` provenance; runbook-derived findings cite `runbook:<url>`. Memory entries accepted from proposals carry `sourceIncidentIds`. |
| V. Suggest only, one approval | PASS | No approve/execute surface is added; reactions are annotations; `pin` marks a timeline row; the memory proposal card admits a fact into memory, not an action. Remediation cards keep `SuggestionLine` semantics. No outbound message is sent by this feature. |
| VI. Monorepo & NestJS | PASS | All code in `apps/core-api`, `apps/web`, `apps/edge` (the bundled `mcp-serve` `get_brief` picks named fields, so the four new frame fields are added there and Phase 3 ships an Edge build), `apps/docs`, `libs/*`. The Go CLI's brief needs the same four fields, a sequenced follow-up PR in `landfalls-ai/landfall-cli` (research R20); nothing else about it changes. New routes are Nest controllers with zod pipes and the existing guards. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/` (events, http, brief). Unit coverage for every projection and renderer; integration suites `web-presence` and `room-context`; harness checks `run-progress-row`, `no-percentage-rendered`, `reactions-visible-to-agents`, `beacon-quiet-on-room-talk`; the `org-memory-cited` harness check is updated for the proposal step. |

**Integration Definition of Done** — N/A. No externally-facing integration is added or
materially changed: the runbook read is a guarded fetch of a URL the customer's alert already
carries (no connector, no credentials, no catalog entry, no trigger), and the GitHub change card
uses the existing GitHub plugin operations through the existing signal path.

**Post-design re-check (after Phase 1)**: unchanged. One point sharpened: R11 moves the
resolution-time memory write from direct to proposal-gated; the harness check that depended on the
direct write is updated rather than weakened.

**Mandatory senior design review** (constitution v1.3.0): run 2026-09-21, 18 findings (8
must-fix, 7 should-fix, 3 notes), all fixed in the same commit, none deferred. Outcome and the
list of what was wrong are recorded at the end of `research.md`. Method note: no more capable
model than the author is available here, so the review was an independent, source-opening pass
by a separate session of the same model; the method requirement is met, the model-identity
requirement is recorded as unmet.

## Project Structure

### Documentation (this feature)

```text
specs/20260921-101054-war-room-chat-context/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── events.md
│   ├── http.md
│   └── brief.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks output
```

### Source Code (repository root)

```text
libs/contracts/
├── src/dto/room-events.ts         # NEW: zod schemas for the twelve event payloads
├── src/dto/incidents.ts           # HUMAN_ONLY_EVENT_TYPES widened; limit/beforeSeq query schema
├── src/trigger-events.ts          # incident.triggered gains links[]
├── src/dto/governance.ts          # chatQuestionGraceMs
├── src/index.ts                   # export ./dto/room-events
├── test/human-only-events.spec.ts # membership assertion updated
└── openapi/*.yaml                 # entries for the new routes (hand-maintained, openapi-typescript)

libs/config/src/
├── config.schema.ts               # CHAT_REACTION_QUESTION_GRACE_MS; ALWAYS_REPLY default 'false'
└── app-config.service.ts          # chatReaction.questionGraceMs

libs/context-frame/src/
├── types.ts                       # ContextFrame.attachments/instructions/listening/focus
├── attachments.ts                 # NEW: projectAttachments, projectListening, latestSteer
├── brief.ts                       # assembleFrame passes the new fields through
└── delta.ts                       # SUBSTANTIVE_TYPES rows for every new type

libs/vetting/src/types.ts          # ContextItemKind gains 'pinned-message'
libs/product-analytics/src/map-timeline-event.ts   # new types mapped
libs/net-policy                    # unchanged; resolveAndValidate + safeFetch reused
libs/signals/src/plugins/github/   # unchanged; listPullRequests filtered in the service

libs/warroom-ui/src/
├── ds/tokens.css                  # --hue-1..4 in all three theme blocks
├── lib/confidence.ts              # NEW: confidenceLevel ladder
├── lib/projections/               # NEW: runs.ts, threads.ts, reactions.ts, unread.ts
├── warroom/
│   ├── RosterStrip.tsx            # NEW: replaces PresenceStrip in RoomPanel
│   ├── ChatStream.tsx             # allow-list, thread runs, unread divider, day separators, placeholder rows
│   ├── messageRenderers.tsx       # left-aligned rows, AgentRow anatomy, cards, RunProgressRow
│   ├── markdownNodes.tsx          # NEW: marked lexer → restricted React nodes
│   ├── Composer.tsx               # textarea, @ picker, + attach, paste, reply state
│   ├── MentionPicker.tsx          # NEW
│   ├── ContextStrip.tsx           # NEW: chips above the composer / top of room
│   ├── cards/                     # NEW: MemoryProposalCard, RelatedIncidentsCard, ChangeCard, StagedPlaceholder
│   ├── agentColor.ts              # hue tokens, Beacon uses --ac
│   ├── hooks/useComposer.ts       # optimistic echo, expectedSeq from cache, sinceSeq refetch on 409
│   ├── hooks/useIncidentEvents.ts # limit=200 initial, beforeSeq paging
│   ├── hooks/useLiveRoom.ts       # HTTP presence heartbeat every 30 s + sendBeacon leave (web host only)
│   ├── hooks/useRoomSources.ts    # NEW: GET context/sources
│   ├── WarRoomHeader.tsx          # "what do you suspect?" on Start investigation
│   ├── governance/ContextView.tsx # pinned messages in the lifecycle list
│   └── warroom.css                # .wr-header flex:none; new row/chip/card classes; .wr-msg--human row-reverse removed
├── host.ts                        # WarRoomHost gains presence heartbeat/leave calls (no-op on Edge)
└── api/                           # attachments, instructions, sources, reactions, presence helpers

libs/org-ui/src/
├── admin/BeaconSettings.tsx                     # repointed to the versions API (Phase 3)
├── features/settings/InstructionsSettings.tsx   # NEW: body + per-component sections + versions list
├── pages/OrgDashboardPage.tsx                   # settings section wiring (:124,:137-146,:609-661)
├── host.ts                                      # OrgSettingsSection union
└── api/instructions.ts                          # NEW

apps/core-api/src/
├── edge/edge.controller.ts + edge.service.ts  # POST presence/heartbeat, presence/leave; touchWebPresence
├── incidents/incidents.controller.ts          # limit/beforeSeq; payload validation for new types
├── incidents/incidents-human-only-events.spec.ts # membership updated
├── incidents/room-context.controller.ts       # NEW: context/sources, context/attachments (appends via IncidentsService.appendEvent)
├── signals/signals.controller.ts + signals.service.ts # catalog scoped by source attachment
├── diagnosis/diagnosis.controller.ts          # {focus} body
├── diagnosis/diagnosis.service.ts             # RunScope, focus, runbooks, agent.step, durable facts
├── diagnosis/esm-loader.ts                    # DiagnosisEngine option types mirror
├── diagnosis/reaction-policy.ts               # listening, thread pause, grace
├── diagnosis/chat-reaction.service.ts         # grace wait, step narration
├── diagnosis/runbook-reader.service.ts        # NEW
├── diagnosis/agent-ports.ts                   # NarrationEvent 'step'
├── diagnosis/agent-definition.service.ts      # reads current version, falls back to the column; PUT writes a version
├── instructions/                              # NEW: controller, service, versions (module registered in app.module)
├── org-memory/org-memory-extraction.service.ts# emits memory.proposed instead of writing
├── org-memory/memory-proposal.service.ts      # NEW reactor (OCC marker + unique decisions table; folds on read)
├── org-memory/related-incidents.service.ts    # NEW reactor (OCC marker)
├── org-memory/postgres-memory-store.ts        # expiresAt on create, excluded from active
├── integrations/change-card.service.ts        # NEW reactor (SignalsService.invoke; OCC marker)
├── integrations/github-repo-mapping.controller.ts # NEW: confirm route
├── triggers/providers/{alertmanager,grafana}.provider.ts, libs/triggers/src/pagerduty.ts  # links[]
└── organizations/                              # chatQuestionGraceMs in governance settings

apps/edge/src/mcp-serve/main.ts                # get_brief returns attachments/instructions/listening/focus

libs/diagnosis-agent/src/
├── runner.mjs                                 # focus, scope, runbooks options
├── ports.d.mts                                # NarrationEvent 'step'; run option types
├── system-prompt.mjs                          # scope and focus sections (DATA-fenced)
└── tools.mjs                                  # step narration before each tool call
libs/diagnosis-agent/local-harness/checks/     # run-progress.ts, no-percentage.ts; org-memory check updated
libs/diagnosis-agent/local-harness/collab/plays.ts  # reactions and quiet-room plays

libs/persistence/prisma/
├── schema.prisma                              # OrgInstructionVersion, RelatedIncidentJudgment, MemoryProposalDecision, expiresAt, chatQuestionGraceMs
└── migrations/0068_war_room_context/migration.sql

apps/docs/src/pages/architecture/{WarRoomChat,InvestigationContext}.tsx, nav.ts, App.tsx
apps/core-api/test/integration/{web-presence,room-context}.integration-spec.ts
```

**Structure Decision**: no new deployable, no new lib. Projections live next to their consumers:
frame-level ones in `libs/context-frame` (shared with the edge daemon and `get_brief`), UI-only
ones in `libs/warroom-ui/src/lib/projections`. Reactors join the existing `reactors` role.

## Phasing (each phase is one PR to `dev`)

| Phase | User story | Contents | Depends on |
|---|---|---|---|
| 1 Readability | US1 | tokens and hues, left-aligned rows, `AgentRow` anatomy with ladder and chips, markdown nodes, fold, `RunProgressRow` + `agent.step`, `RosterStrip` with web presence (HTTP heartbeat routes), header `flex:none`, collapsed auto-reply failures, `HUMAN_ONLY_EVENT_TYPES` for `beacon.listening.changed` | none |
| 2 Composer | US2 | textarea + `@` picker, paste → artifact, replies, reactions (pin → Context-tab lifecycle), unread divider, day separators, jump to latest, search box, optimistic echo, pagination, reaction policy (listening, grace, thread pause), `CHAT_REACTION_ALWAYS_REPLY` default flip | 1 |
| 3 Scope | US3 | attachments events + route + strip + picker entries, `ContextFrame` fields, `get_brief` fields (Edge build), catalog scoping, `RunScope`, instructions table/routes/settings page with `BeaconSettings` repointed, runbook links + reader, focus on start and by mention | 2 |
| 4 Memory and change | US4 | memory proposals + expiry, related cards + judgments, change cards + mapping confirm, staged placeholder, docs pages | 1, 3 |

## Complexity Tracking

No constitution violations to justify. Two design choices worth recording because a reviewer
might expect the simpler form:

| Choice | Why | Simpler alternative rejected because |
|---|---|---|
| Versions table for instructions instead of the existing `agent_instructions` column | Spec FR-025 requires versions and audit; the column is overwritten in place | A JSON history array on the column would be unbounded and unqueryable |
| Proposal-gated memory write at resolution instead of the current direct write | Spec FR-028: memory is written only through an accepted proposal | Keeping the direct write alongside proposals would produce duplicate entries and blur who decided |
| Reversing "Beacon answers every message" (operator directive 2026-09-13, PR #2231, `config.schema.ts:291-293`) | The operator's 2026-09-21 brief and spec FR-021 ask for addressed-or-unanswered-question replies only; two humans talking should not cost a model turn each | Keeping always-reply and adding a mute would still make plain room talk a model turn by default |
| Two HTTP presence routes instead of socket-lifecycle presence | `RoomStateService` is provided only by `EdgeModule` and never exported; the gateway has no disconnect hook and two Socket.IO servers | Importing `EdgeModule` into both realtime modules adds two `forwardRef` cycles for a heartbeat |
