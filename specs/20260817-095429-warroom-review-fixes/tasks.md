# Tasks: War-Room UX Repair Pass (Landfall 51 review)

**Input**: `specs/20260817-095429-warroom-review-fixes/` (plan.md, research.md, data-model.md, contracts/timeline-events.md, quickstart.md)
**Tests**: unit tests are part of every pure module (spec SC-008 / plan R14); component shape via `renderToStaticMarkup`.

Paths are relative to the worktree root `/Users/pickjonathan/WorkSpace/landfall-wt-warroom-review`.

## Phase 1: Setup

- [x] T001 Add `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities` to `apps/web/package.json` and install (`pnpm install`); confirm `pnpm nx run web:typecheck` still passes.

## Phase 2: Foundational (blocking prerequisites)

- [x] T002 [P] Create pure `attributionLabel(p)` in `apps/web/src/lib/attribution.ts` (display name → agent label suffix → "(guest)"; never an id) with `apps/web/src/lib/attribution.test.ts` (name only, name+label, guest, agent-label-only, nothing → "Investigator", a UUID in `humanActorId` never appears).
- [x] T003 [P] Create `Attribution` presentational component in `apps/web/src/features/shared/Attribution.tsx` (renders `attributionLabel`, optional `kind`-tinted class) with a `renderToStaticMarkup` shape test `apps/web/src/features/shared/Attribution.test.tsx`.
- [x] T004 [P] Create `isNote(payload)` and `countFindings(events)` in `apps/web/src/lib/findings.ts` (`agent.finding` + `edge.finding` minus `contributionKind === 'note'`) with `apps/web/src/lib/findings.test.ts`.
- [x] T005 [P] Add human-authored event helpers to `apps/web/src/api/incidents.ts`: `resolveIncident(slug,id,expectedSeq,note?)`, `reopenIncident(slug,id,expectedSeq)`, `pinWidget(slug,id,expectedSeq,sourceSeq)`, `unpinWidget(...)`, `markAppliedExternally(slug,id,expectedSeq,sourceSeq,note?)` as thin `appendIncidentEvent` wrappers; export a `HUMAN_ONLY_EVENT_TYPES` const from `libs/contracts/src/events.ts` (or nearest existing events module) for reuse by the server.
- [x] T006 [P] Server: in `apps/core-api/src/incidents/incidents.controller.ts` `appendEvent`, throw `ForbiddenException('human-only event type')` when `req.user?.edge` and `body.type` is one of `status.changed | widget.pinned | widget.unpinned | remediation.applied-externally`; add unit cases to `apps/core-api/src/incidents/incidents.controller.spec.ts` (edge principal 403 for each type; member principal passes through).
- [x] T007 [P] Server: in `apps/core-api/src/incidents/incidents.service.ts` `appendEvent`, extend the #1305 `displayName` stamping from `chat.message` to the four human-only types; add a unit case in `apps/core-api/src/incidents/incidents.service.spec.ts` (client-supplied `displayName` overwritten).
- [x] T008 [P] `libs/edge-consolidation`: add `'note'` to `CONTRIBUTION_KINDS`/`ContributionKind` in `libs/edge-consolidation/src/types.ts` and a `case 'note'` in `contributionEvent` (`libs/edge-consolidation/src/events.ts`) producing `EDGE_EVENT_TYPES.finding` with `contributionKind: 'note'`; add a test in `libs/edge-consolidation/test/` (note → edge.finding with marker; finding → no marker).
- [x] T009 [P] Update `apps/web/src/api/incidents.ts` `IncidentEvent` payload typing hints if needed and add `sub?: string` to the `warroom` route + `href.warroom(slug, incident, sub?)` in `apps/web/src/app/routes.ts` (parseRoute reads `p.get('sub')`).

**Checkpoint**: foundation ready; user stories can proceed in parallel.

## Phase 3: User Story 1 — The room tells the truth (P1)

- [x] T010 [P] [US1] Rewrite `apps/web/src/widgets/projectEdgeWidgets.ts` to build provenance via `attributionLabel` (never `humanActorId`) and carry `sourceSeq`, `humanActorId`, `displayName`, `edgeAgentLabel`, `kind` on the VM (extend `WidgetVM` in `apps/web/src/widgets/types.ts` with optional `sourceSeq`, `attribution`); update `apps/web/src/widgets/projectEdgeWidgets.test.ts` (or create) asserting no UUID appears in `resource`.
- [x] T011 [P] [US1] `apps/web/src/features/warroom/markdownToSafeHtml.ts`: wrap output in a full document with `<meta charset="utf-8">` and an inline base stylesheet; Blob type `text/html;charset=utf-8`; extend `markdownToSafeHtml.test.ts` (charset present, em dash survives, no `<script>` in wrapper).
- [x] T012 [P] [US1] Create `groupChatRows(events)` in `apps/web/src/features/warroom/coalesceQueries.ts` (runs of ≥2 consecutive `agent.query` → `QueryGroup { kind:'query-group', events, total, denied, firstSeq }`) with `coalesceQueries.test.ts` (single query stays a row; 77 denied → 1 group; interleaved chat splits groups).
- [x] T013 [P] [US1] Create `overlayFindingCount(widget, n)` in `apps/web/src/widgets/statusOverlay.ts` (replaces the `Findings so far:` logView line of the `w-status` widget only) with `statusOverlay.test.ts`.
- [x] T014 [US1] `apps/web/src/features/warroom/messageRenderers.tsx`: use `Attribution` for edge bubbles and human bubbles; denied `agent.query` rows show `source/operation · resource`; add `renderQueryGroup(group)` (a `<details>` row "N queries · M denied" expanding to rows); `agent.message` with `disclosedAsTemplated === true` renders `<div class="wr-autoreply">` ("auto-reply · no model · based on …") instead of `AgentBubble`; label an `edge.finding` with `contributionKind:'note'` as "note".
- [x] T015 [US1] `apps/web/src/features/warroom/ChatStream.tsx`: render `groupChatRows(chatEvents)` output (groups via `renderQueryGroup`, singles via `renderMessage`); keep flag buttons for flaggable singles.
- [x] T016 [US1] `apps/web/src/features/warroom/CanvasPanel.tsx`: `AgentActivityCard` takes `investigation` and labels `live` only when running, else `ended`; trail lines and `OtherInvestigatorsSection` use `attributionLabel`.
- [x] T017 [US1] `apps/web/src/pages/WarRoomPage.tsx`: apply `overlayFindingCount(widget, countFindings(events))` to the projected `w-status` widget; `apps/web/src/pages/StatusPage.tsx`: use `countFindings` for the Findings tile and `Attribution` for feed rows, label notes.
- [x] T018 [US1] `apps/web/src/widgets/ArtifactCard.tsx` and `WidgetCard.tsx`: footer uses `Attribution` (artifact: displayName + "(agent)"/"(guest)" via the shared label; widget: `widget.attribution` when present, else existing resource text). CSS for `.wr-autoreply`, `.wr-querygroup` in `apps/web/src/features/warroom/warroom.css`.

**Checkpoint**: US1 verifiable via quickstart steps 1–6.

## Phase 4: User Story 2 — A human can end the incident (P1)

- [x] T019 [P] [US2] Create `ResolveControl` in `apps/web/src/features/warroom/ResolveControl.tsx`: props `{ status, archived, nextSeq, onResolve(note?), onReopen, pending, error }`; Resolve button → inline confirm with optional note; Reopen when `isEndedStatus(status)`; hidden when `archived`. Shape test `ResolveControl.test.tsx` (open → Resolve present; resolved → Reopen; archived → nothing).
- [x] T020 [US2] Wire in `apps/web/src/pages/WarRoomPage.tsx`: mutations calling `resolveIncident`/`reopenIncident` with `expectedSeq = events.length` (or the page's existing next-seq source, see `useComposer.ts`), 409 → set error "changed by someone else, refreshed" + invalidate events; pass `onResolve/onReopen` and status into `WarRoomHeader` (add a `resolveSlot?: React.ReactNode` prop in `apps/web/src/features/warroom/WarRoomHeader.tsx`, rendered next to the status pill).
- [x] T021 [US2] `apps/web/src/pages/StatusPage.tsx`: render the same `ResolveControl` beside "Current status" using the same mutations (extract a `useResolveIncident(slug, incident, events)` hook in `apps/web/src/features/warroom/hooks/useResolveIncident.ts` shared by both pages).
- [x] T022 [US2] Verify header/status pill/clock react: `WarRoomHeader` `endedAt` from `incidentEndedAt(events)` already wired; confirm LIVE marker hides when ended (adjust `live` prop derivation in `WarRoomPage.tsx` if it ignores ended status).

**Checkpoint**: quickstart 7–8.

## Phase 5: User Story 3 — Sub-investigations outlive the session (P2)

- [x] T023 [P] [US3] Create `projectInvestigators(events, presence, nowMs)` in `apps/web/src/features/warroom/investigators.ts` (roster from every `edge.*` event keyed `humanActorId::agentInstanceId`; state present/away/left; live presence refines) with `investigators.test.ts` (left investigator listed as left; presence upgrades to present; three sessions of one person = three entries).
- [x] T024 [P] [US3] Create `pinnedWidgetSeqs(events)` in `apps/web/src/features/warroom/pins.ts` (last `widget.pinned`/`widget.unpinned` per `sourceSeq` wins) with `pins.test.ts`.
- [x] T025 [US3] `apps/web/src/features/warroom/CrewFilter.tsx`: render `projectInvestigators(...)` instead of raw presence; chip shows a small state mark (present dot / "away" / "left"); keep `chipKey`; `RoomPanel.tsx` passes `events` through.
- [x] T026 [US3] `apps/web/src/pages/WarRoomPage.tsx`: initialise `subTab` from route `sub` on mount; on `subTab` change `history.replaceState` to `href.warroom(slug, incident, sub)`; unknown `sub` (no roster entry) → shared canvas + a one-line notice; sub-investigation resolves `displayName/edgeAgentLabel/kind` from the roster (not only live presence).
- [x] T027 [US3] Pin/unpin: `WidgetCard.tsx` gets an `actions` slot; in `CanvasPanel.tsx` sub view pass a "Pin to shared canvas"/"Unpin" action for edge widgets (uses `pinWidget`/`unpinWidget` from T005 via callbacks from `WarRoomPage`); shared canvas renders `projectEdgeWidgets(events)` filtered to `pinnedWidgetSeqs` (matched via `sourceSeq`, and by actor+title after supersession) after agent widgets, with a "pinned" badge and `Attribution`.
- [x] T028 [US3] `messageRenderers.tsx`: system lines for `widget.pinned` / `widget.unpinned` ("{name} pinned {title} to the shared canvas"); `ChatStream.tsx` filter admits them.

**Checkpoint**: quickstart 9–10.

## Phase 6: User Story 4 — The wall is something you can work with (P2)

- [x] T029 [P] [US4] Create pure layout module `apps/web/src/features/warroom/state/canvasLayout.ts` (`Layout {v:1, order:string[], size:Record<string,{h?:number,span?:1|2|3}>}`, `applyLayout(ids, layout)`, `moveInOrder`, `setSize`, `loadLayout(key)`, `saveLayout(key, layout)` using `localStorage`, key `lf.canvasLayout.<slug>.<incident>.<scope>`) with `canvasLayout.test.ts` (saved order kept, unknown appended, stale dropped, size roundtrip).
- [x] T030 [P] [US4] Create `CardActions` in `apps/web/src/features/warroom/CardActions.tsx` (Expand / Open in new tab buttons; Expand renders children into `ds/Modal` full height `.wr-expand`); shape test `CardActions.test.tsx`.
- [x] T031 [US4] `ArtifactCard.tsx`: add `CardActions` (Expand re-renders the same iframe/img/pre from the same blob URL; Open in tab `window.open(blobUrl,'_blank','noopener')`); `WidgetCard.tsx`: Expand only (widgets have no standalone document; recorded in research R9).
- [x] T032 [US4] Create `CanvasWall` in `apps/web/src/features/warroom/CanvasWall.tsx`: `DndContext` + `SortableContext` (pointer + keyboard sensors) over card ids, `useSortable` wrapper with a drag handle in the card head, a bottom-right resize handle (pointer events) writing `size[id].h`/`span` via `useCanvasLayout`; hook `apps/web/src/features/warroom/hooks/useCanvasLayout.ts` (load on mount, save on change, per scope key).
- [x] T033 [US4] Use `CanvasWall` in `CanvasPanel.tsx` for both the shared canvas (scope `shared`) and sub view (scope `sub:<humanActorId>`), rendering `WidgetCard`/`ArtifactCard` items in `applyLayout` order; CSS for handles, `.wr-expand`, spans in `warroom.css`/`widgets.css`; respect `prefers-reduced-motion`.

**Checkpoint**: quickstart 11–12.

## Phase 7: User Story 5 — The room's record stays true (P3)

- [x] T034 [P] [US5] `apps/web/src/features/warroom/remediationStatus.ts`: fold `remediation.applied-externally` into `appliedExternally: Map<number,{by,note,at}>` keyed by `sourceSeq` and, when the source is a `remediation.proposed`, also into the `remediationId` status as stage `'applied-externally'`; extend `remediationStatus.test.ts` (repeat records collapse; edge proposal keyed by seq).
- [x] T035 [P] [US5] `projectEdgeWidgets.ts`: supersede by `humanActorId::title` (latest is the card, `versions` older-first-newest, `sourceSeq` per version); tests: two same-title widgets → one card with 1 version; different actors keep separate cards.
- [x] T036 [US5] `messageRenderers.tsx`: "Mark applied externally" action on `edge.action.proposed`, `agent.remediation.proposed`, and `remediation.proposed` bubbles (calls `ctx.onMarkApplied(seq, note?)`), bubble shows "applied externally by {name}" and hides Approve; system line for `remediation.applied-externally`; `ChatStream.tsx` filter admits it; `WarRoomPage.tsx` wires `markAppliedExternally` mutation into the render context.
- [x] T037 [US5] `WidgetCard.tsx`: "N previous version(s)" toggle listing older versions' rendered bodies (collapsed by default).
- [x] T038 [US5] Note kind end-to-end in web: `messageRenderers.tsx` (T014 label), `StatusPage.tsx` (excluded from count, labelled), `CanvasPanel.tsx` trail (`◇ note —`); confirm `countFindings` used everywhere a finding count is shown (`grep -rn "edge.finding" apps/web/src` review).

**Checkpoint**: quickstart 13–15.

## Phase 8: User Story 6 — A question gets connected to its answer (P3)

- [x] T039 [P] [US6] Create `answersFor(events)` in `apps/web/src/features/warroom/answers.ts` (for each `chat.message` with `displayName`, later `edge.finding` whose `text` starts with `@<displayName>` case-insensitively; returns `Map<questionSeq, {seq, name, at}[]>`) with `answers.test.ts` (match, no match, two answers, name prefix boundary).
- [x] T040 [US6] `messageRenderers.tsx` / `ChatStream.tsx`: human bubble renders "answered by {name} · {time}" links from `answersFor`; clicking scrolls to `[data-seq]` and flashes (add `data-seq` on rendered rows if absent); templated auto-reply line (T014) is placed directly under its `inReplyToSeq` question when adjacent, otherwise stays in order.

**Checkpoint**: quickstart 16.

## Phase 9: Polish & cross-cutting

- [x] T041 Run `pnpm nx run web:typecheck`, `pnpm nx test web`, `pnpm nx test core-api --testPathPattern=incidents`, `pnpm nx test edge-consolidation`, `pnpm nx build web`; fix anything red; record counts in this file.
- [x] T042 Review every place `humanActorId` is rendered in `apps/web/src` (`grep -rn "humanActorId" apps/web/src | grep -v test`) and confirm none reaches text output (SC-001).
- [x] T043 Update `CLAUDE.md` Active plan paragraph with implementation status + test counts; commit.
- [x] T044 Push branch, open PR against `dev` with the story summary, quickstart pointers, and `cross-repo-followup.md` link.

## Implementation record (2026-08-17)

- All 44 tasks done. Regression, independently re-run: `apps/web` 38/38 suites, 225/225 tests (48 new across 14 new test files); `libs/edge-consolidation` 2/2 suites, 17/17 (3 new); `libs/contracts` 4/4, 52/52 (2 new); `apps/core-api` incidents+edge units 15/15 suites, 170/170 (9 new in `incidents-human-only-events.spec.ts`). Clean `tsc --noEmit` for `apps/web` and `apps/core-api`; clean production `vite build` (301 modules, `@dnd-kit` bundled).
- Composed-render smoke (not committed, `apps/web/.smoke`, Vite SSR build + node): `ResolveControl`, `CrewFilter`, `ChatStream`, `CanvasPanel` (shared and sub view) rendered over a Landfall-51-shaped timeline through the REAL modules incl. dnd-kit — 16/16 checks: no UUID in output, "30 queries · 30 denied" group, denied rows show `cloudwatch/filterLogEvents`, auto-reply line, note label, "answered by jhonny · edge-agent", left-investigator chip, "ended" activity label, applied-externally, pinned badge, "1 previous version", drag handle, resize grip, expand action, resolve button, pin action.
- Deliberate scope notes: widgets offer Expand only (no standalone document to open in a tab, research R9); the CLI half of the `note` kind is `cross-repo-followup.md`; the interactive checks in quickstart.md (real drag, real 409, real resolve on Landfall 51) need the deployed dev app — no jsdom in this repo, and no operator session available to a local dev server without a password.
- Server-side stamping of `displayName` on the human-only types (T007) is covered by the shared `isHumanOnlyEventType` helper test in `libs/contracts` plus the controller spec; `IncidentsService.appendEvent` has no unit harness of its own (it never had one for the #1305 chat stamping either), so that line is verified by the same helper both call sites read.


## Dependencies

- Phase 2 before all stories. US1–US6 are independent of each other except: US3 T027 uses `WidgetCard` `actions` slot (introduced in T027 itself, reused by US4 T031); US5 T035 supersession informs US3 pin matching (T027 handles both `sourceSeq` and actor+title, so either order works).
- Suggested order: US1 → US2 → US3 → US5 → US4 → US6 (US4 touches the wall structure last, after cards have their actions).

## Parallel opportunities

- T002–T009 all parallel (different files).
- Within US1: T010–T013 parallel; within US3: T023–T024; within US4: T029–T030; US5: T034–T035.

## MVP

US1 + US2 (Phases 3–4): the room becomes readable and closable.
