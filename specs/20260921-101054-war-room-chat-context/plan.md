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
| II. Security & tenant isolation | PASS | Every new route sits under the existing `SessionAuthGuard, PoliciesGuard` with `@RequirePermission('member'\|'admin', organization)` (pattern: `apps/core-api/src/organizations/governance-settings.controller.ts:21-23`). New tables get `tenant_id` and the RLS policy of every tenant table (migration 0068). Attachment refs are validated server-side against the tenant's own repos, map elements, integrations, artifacts and incidents before append (data-model validation rules). Runbook fetch goes through `safeFetch` with `allowInsecureUrls` clamped to false in production (`libs/config/src/app-config.service.ts:593-596`). Human-only event types are enforced at `incidents.controller.ts:115-117` via the widened `HUMAN_ONLY_EVENT_TYPES`. |
| III. Stateless & N-up safe | PASS | The three new reactors (`MemoryProposalService`, `RelatedIncidentsService`, `ChangeCardService`) run under `BACKGROUND_ROLES=reactors` and claim per-incident work under `pg_advisory_xact_lock` like the extraction listener (`org-memory-extraction.service.ts:118`). The grace-window reply decides after the wait through the existing at-most-once `agent.reaction` claim (`chat-reaction.service.ts:208-230`); a lost timer loses one optional reply, never correctness (research R7). Web presence lives in the shared `RoomStateService`, not in the gateway process. |
| IV. Event-sourced truth & provenance | PASS | Twelve new event types (contracts/events.md), every UI state a pure projection (data-model.md). `org_instruction_versions` is append-only; `related_incident_judgments` is rebuildable from `related.judged`. Chips render the finding's existing `resource`/`codeRef`/`evidence[]` provenance; runbook-derived findings cite `runbook:<url>`. Memory entries accepted from proposals carry `sourceIncidentIds`. |
| V. Suggest only, one approval | PASS | No approve/execute surface is added; reactions are annotations; `pin` marks a timeline row; the memory proposal card admits a fact into memory, not an action. Remediation cards keep `SuggestionLine` semantics. No outbound message is sent by this feature. |
| VI. Monorepo & NestJS | PASS | All code in `apps/core-api`, `apps/web`, `apps/docs`, `libs/*`. The CLI needs no change (research R20); an optional `set_context` tool is a recorded follow-up in `landfalls-ai/landfall-cli`. New routes are Nest controllers with zod pipes and the existing guards. |
| VII. Spec-driven, test-backed | PASS | Contracts in `contracts/` (events, http, brief). Unit coverage for every projection and renderer; integration suites `web-presence` and `room-context`; harness checks `run-progress-row`, `no-percentage-rendered`, `reactions-visible-to-agents`, `beacon-quiet-on-room-talk`; the `org-memory-cited` harness check is updated for the proposal step. |

**Integration Definition of Done** — N/A. No externally-facing integration is added or
materially changed: the runbook read is a guarded fetch of a URL the customer's alert already
carries (no connector, no credentials, no catalog entry, no trigger), and the GitHub change card
uses the existing GitHub plugin operations through the existing signal path.

**Post-design re-check (after Phase 1)**: unchanged. One point sharpened: R11 moves the
resolution-time memory write from direct to proposal-gated; the harness check that depended on the
direct write is updated rather than weakened.

**Mandatory senior design review** (constitution v1.3.0): not yet run. To be run against
`spec.md`, this file, `research.md`, `data-model.md` and `contracts/` before `/speckit-tasks`,
verifying every path:line claim above against the source; outcome recorded in `research.md`.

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
libs/contracts/src/dto/
├── room-events.ts                 # NEW: zod schemas for the twelve event payloads
├── incidents.ts                   # HUMAN_ONLY_EVENT_TYPES widened; limit/beforeSeq query schema
└── trigger-events.ts              # incident.triggered gains links[]

libs/context-frame/src/
├── types.ts                       # ContextFrame.attachments/instructions/listening/focus
├── attachments.ts                 # NEW: projectAttachments, projectListening, latestSteer
├── brief.ts                       # assembleFrame passes the new fields through
└── delta.ts                       # classifyEvent rows for the new types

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
│   ├── hooks/useLiveRoom.ts       # presence.heartbeat every 30 s
│   ├── hooks/useRoomSources.ts    # NEW: GET context/sources
│   ├── WarRoomHeader.tsx          # "what do you suspect?" on Start investigation
│   └── warroom.css                # .wr-header flex:none; new row/chip/card classes; --human row-reverse removed
└── api/                           # attachments, instructions, sources, reactions helpers

libs/org-ui/src/
├── features/settings/InstructionsSettings.tsx   # NEW: Settings → Investigation
└── api/instructions.ts                          # NEW

apps/core-api/src/
├── realtime/realtime.gateway.ts               # web presence on subscribe/heartbeat/unsubscribe
├── incidents/incidents.controller.ts          # limit/beforeSeq; payload validation for new types
├── incidents/incidents.service.ts             # displayName stamp for the new human-only types
├── incidents/room-context.controller.ts       # NEW: context/sources, context/attachments
├── diagnosis/diagnosis.controller.ts          # {focus} body
├── diagnosis/diagnosis.service.ts             # RunScope, focus, runbooks, agent.step, durable facts
├── diagnosis/reaction-policy.ts               # listening, thread pause, grace
├── diagnosis/chat-reaction.service.ts         # grace wait, step narration
├── diagnosis/runbook-reader.service.ts        # NEW
├── diagnosis/agent-ports.ts                   # NarrationEvent 'step'
├── instructions/                              # NEW: controller, service, versions
├── org-memory/org-memory-extraction.service.ts# emits memory.proposed instead of writing
├── org-memory/memory-proposal.service.ts      # NEW reactor
├── org-memory/related-incidents.service.ts    # NEW reactor
├── org-memory/postgres-memory-store.ts        # expiresAt on create, excluded from active
├── integrations/change-card.service.ts        # NEW reactor
├── integrations/github-repo-mapping.controller.ts # NEW: confirm route
├── triggers/providers/{alertmanager,grafana}.provider.ts, libs/triggers/src/pagerduty.ts  # links[]
└── organizations/                              # chatQuestionGraceMs in governance settings

libs/diagnosis-agent/src/
├── runner.mjs                                 # focus, scope, runbooks options
├── system-prompt.mjs                          # scope and focus sections (DATA-fenced)
└── tools.mjs                                  # step narration before each tool call
libs/diagnosis-agent/local-harness/checks/     # run-progress.ts, no-percentage.ts; org-memory check updated
libs/diagnosis-agent/local-harness/collab/plays.ts  # reactions and quiet-room plays

libs/persistence/prisma/
├── schema.prisma                              # OrgInstructionVersion, RelatedIncidentJudgment, expiresAt, chatQuestionGraceMs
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
| 1 Readability | US1 | tokens and hues, left-aligned rows, `AgentRow` anatomy with ladder and chips, markdown nodes, fold, `RunProgressRow` + `agent.step`, `RosterStrip` with web presence, header `flex:none`, collapsed auto-reply failures, `HUMAN_ONLY_EVENT_TYPES` for `beacon.listening.changed` | none |
| 2 Composer | US2 | textarea + `@` picker, paste → artifact, replies, reactions, unread divider, day separators, jump to latest, search box, optimistic echo, pagination, reaction policy (listening, grace, thread pause), `CHAT_REACTION_ALWAYS_REPLY` default flip | 1 |
| 3 Scope | US3 | attachments events + route + strip + picker entries, `ContextFrame` fields, `RunScope`, instructions table/routes/settings page, runbook links + reader, focus on start and by mention | 2 |
| 4 Memory and change | US4 | memory proposals + expiry, related cards + judgments, change cards + mapping confirm, staged placeholder, docs pages | 1, 3 |

## Complexity Tracking

No constitution violations to justify. Two design choices worth recording because a reviewer
might expect the simpler form:

| Choice | Why | Simpler alternative rejected because |
|---|---|---|
| Versions table for instructions instead of the existing `agent_instructions` column | Spec FR-025 requires versions and audit; the column is overwritten in place | A JSON history array on the column would be unbounded and unqueryable |
| Proposal-gated memory write at resolution instead of the current direct write | Spec FR-028: memory is written only through an accepted proposal | Keeping the direct write alongside proposals would produce duplicate entries and blur who decided |
