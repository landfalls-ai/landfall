# Research: War-Room UX Repair Pass

Every decision below was resolved unattended (operator asked for a full run) and grounded by reading the code named, not inferred.

## R1. Attribution: one component, payload-derived

- **Decision**: a shared `Attribution` presentational component in `apps/web/src/features/shared/Attribution.tsx` plus a pure `attributionLabel()` in `apps/web/src/lib/attribution.ts` (display name, then agent label, then "(guest)"), used by `messageRenderers.tsx`, `StatusPage.tsx`, `WidgetCard`/`projectEdgeWidgets`, `ArtifactCard`, `CanvasPanel` trail and other-investigator sections.
- **Rationale**: `projectEdgeWidgets.ts:24` builds `who` from `p.humanActorId` although `libs/edge-consolidation/src/events.ts base()` already stamps `displayName` and `kind` on every edge payload (feature 024). Four renderers currently print four formats. `lib/format.ts participantName()` is the existing fallback chain; the new helper wraps it and adds the agent-label suffix in one place.
- **Alternatives**: patch each renderer in place (rejected: the review found four drifts precisely because there are four copies).

## R2. Markdown charset and base stylesheet

- **Decision**: `markdownToBlobUrl` wraps the `marked` output in `<!doctype html><html><head><meta charset="utf-8"><style>…</style></head><body>…</body></html>` and creates the Blob with `type: 'text/html;charset=utf-8'`. The stylesheet is a small system-font reading style (max-width, line-height, code blocks, tables), no external resources.
- **Rationale**: `markdownToSafeHtml.ts:30` creates `new Blob([html], { type: 'text/html' })`; the sandboxed iframe defaults to windows-1252 for a document with no charset, which is the "â€"" seen live. Sandbox stays `sandbox=""`; the wrapper adds no scripts, so the existing security proof holds.
- **Alternatives**: `srcdoc` (rejected: changes the frame's origin model and the existing revoke discipline); base64 data URL (rejected: no benefit over blob).

## R3. "Live" label and finding count

- **Decision**: `AgentActivityCard` takes `investigation` and shows `live` only for `'running'`, otherwise `ended`. The `w-status` widget's "Findings so far" line is overlaid at projection time in `WarRoomPage` (a pure `overlayFindingCount(widget, count)` in `apps/web/src/widgets/statusOverlay.ts`) with `countFindings(events)` shared with `StatusPage`.
- **Rationale**: the widget's stored data is an immutable event written by the diagnosis run (`status-widget.ts`), refreshed only by the chat reactor; edge findings arrive later and never touch it. Overlaying at render time is the only way to make FR-004 true for historical timelines with no backfill (FR-024). The same `countFindings()` guarantees the Status page and the widget agree by construction.
- **Alternatives**: server-side upsert of w-status on every edge finding (rejected: new coupling from EdgeService into DiagnosisService and one more event per finding for a number the client can fold itself).

## R4. Coalescing query rows

- **Decision**: a pure `groupChatRows(events)` in `apps/web/src/features/warroom/coalesceQueries.ts` folds runs of consecutive `agent.query` events into a `QueryGroup { events, denied, total }`; `ChatStream` renders a group as one `<details>`-style row ("N queries · M denied", expandable). Denied rows render `source/operation · resource` (payload carries the triple since spec 079; `resource` alone was the model's guess).
- **Rationale**: 77 identical rows made Landfall 51's chat one full viewport of "denied · logs". Grouping is presentation only; the timeline is untouched. Native `<details>` needs no state and works with keyboard.
- **Alternatives**: cap the visible rows (rejected: hides evidence); server-side aggregation (rejected: changes the timeline).

## R5. Templated auto-reply

- **Decision**: `agent.message` with `disclosedAsTemplated === true` renders as a compact `wr-autoreply` line ("auto-reply, no model · based on: …") attached under the question (`inReplyToSeq`), never as a Diagnosis Agent bubble. Non-templated `agent.message` is unchanged.
- **Rationale**: `chat-reaction.service.ts` already stamps `synthesized: false, disclosedAsTemplated: true`; zero references in `apps/web`. The disclosure exists server-side and the UI just never showed it.

## R6. Resolve and reopen

- **Decision**: `apps/web/src/api/incidents.ts` gains `resolveIncident(slug, id, expectedSeq, note?)` and `reopenIncident(...)`, both thin wrappers over `appendIncidentEvent` with `type: 'status.changed'` and `payload: { status: 'resolved' | 'open', note? }`. Header gets a Resolve button (confirm popover with optional note) when status is not ended and not archived; a Reopen button when ended. `StatusPage` gets the same pair. 409 → toast + refetch.
- **Server-side hardening (small, additive)**: `IncidentsController.appendEvent` refuses `status.changed`, `widget.pinned`, `widget.unpinned`, `remediation.applied-externally` from an edge/guest-scoped principal (`req.user.edge`) with 403, and `IncidentsService.appendEvent` stamps `displayName` on those human-authored types the same way it already does for `chat.message` (#1305) so system lines can name who acted without a lookup.
- **Rationale**: the backend already accepts `status.changed` (`incidents.service.ts:333-364` even sends the resolved-notice email on the open→resolved transition), `lib/incidentEnd.ts` freezes the clock, `WarRoomHeader` already takes `endedAt`. Only the control was missing. The 403 makes FR-010 a server property rather than a CLI courtesy: the CLI's MCP tools never call this endpoint with those types today, but an edge token *could* reach it.
- **Alternatives**: a dedicated `POST /incidents/:id/resolve` (rejected: a second path for what is one event; the fold already handles it).

## R7. Durable investigator roster

- **Decision**: a pure `projectInvestigators(events, presence, nowMs)` in `apps/web/src/features/warroom/investigators.ts` folds every `edge.*` event into roster entries keyed by `humanActorId::agentInstanceId` (the same pair as `chipKey`), with state `present` (live presence says active), `away` (present-but-silent or presence unreachable), or `left` (an `edge.participant.left` and no live entry). `CrewFilter` renders this roster instead of raw presence. `subTab` is mirrored into `?sub=<humanActorId>` on the warroom route (`routes.ts` gains an optional `sub`; `WarRoomPage` reads it on mount and `history.replaceState`s on change).
- **Rationale**: `edge.service.ts:194 getPresence` deliberately drops participants who left (feature 116) and `CrewFilter` is the only `setSubTab` entry, so a disconnected investigator's dashboard is unreachable ("0 ACTIVE" on Landfall 51 today). The timeline is durable; presence is a refinement.
- **Alternatives**: change `getPresence` to keep left participants (rejected: it is a live store with a TTL; the durable answer belongs to the timeline fold the client already has in memory).

## R8. Pin to shared canvas

- **Decision**: additive human-authored events `widget.pinned { sourceSeq }` and `widget.unpinned { sourceSeq }` where `sourceSeq` is the seq of the `edge.widget` event. A pure `pinnedWidgetSeqs(events)` fold (last event per `sourceSeq` wins) decides; the shared canvas renders `projectEdgeWidgets(events)` filtered to pinned seqs after the agent widgets, with the original attribution and a "pinned" badge. Because R11 makes edge widgets supersede by actor+title, the pin resolves to the identity (actor + title) of the source event, so a pinned widget shows its latest version.
- **Rationale**: FR-014 asks for a room-wide, reversible, event-sourced pin. No new table (FR-023).

## R9. Card expand / open in new tab

- **Decision**: `ArtifactCard` and `WidgetCard` get a small action row (Expand, Open in tab). Expand renders the same content into the existing `ds/Modal` at full height (`.wr-expand`), for artifacts using the same blob URL and the same `sandbox=""` iframe. Open in tab uses `window.open(blobUrl, '_blank', 'noopener')` for artifacts; for widgets, a standalone rendering of the widget body in a new blob document is out of scope, so widgets offer Expand only (recorded here, spec FR-015 satisfied for artifacts, expand for both).
- **Rationale**: spec 115 replaced the modal viewer with inline cards and left no full-size path; the modal component still exists.

## R10. Reorder and resize

- **Decision**: adopt `@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities` for reorder (keyboard sensor included, satisfies the keyboard scenario). Resize is a ~40-line pointer handle on the card's bottom-right corner writing `{ h }` (px) and `{ span: 1|2|3 }` (flex-basis multiplier) into a per-viewer layout store. Layout state: `apps/web/src/features/warroom/state/canvasLayout.ts` (pure: order array + sizes map, `applyLayout(cards, layout)` keeps saved order, appends unknown, drops stale), persisted in `localStorage` under `lf.canvasLayout.<slug>.<incident>`; a `useCanvasLayout` hook wraps it. Sub-investigation and shared canvas each get their own key.
- **Rationale**: buy over build for the hard part (drag semantics, sensors, accessibility); `react-grid-layout` was evaluated and rejected: it imposes a fixed 12-column absolute grid that fights the existing flex-wrap wall and its CSS, brings its own resize/drag CSS, and its React 18 typing is looser. dnd-kit is headless, so the existing `.wr-wall` and card CSS stay.
- **Testing**: layout logic is pure and unit-tested; the DnD component is exercised by `renderToStaticMarkup` for shape only (the environment has no jsdom, per `jest.config.ts`).

## R11. Widget supersession and record integrity

- **Decision**: `projectEdgeWidgets` groups `edge.widget` events by `humanActorId::title`; the latest becomes the card, earlier ones are attached as `versions` (count shown, previous data reachable via a "previous versions" toggle in the card). `remediation.applied-externally { sourceSeq, note? }` is a human-authored additive event; `deriveRemediationStatus` gains a stage `'applied-externally'` keyed by `sourceSeq` for edge proposals and by `remediationId` when the source is a `remediation.proposed`; the proposal bubble shows "applied externally by {name}" and hides Approve; a system line renders the record. Repeat records for one source collapse to one line.
- **Rationale**: Landfall 51's proposal still reads "awaiting approval" and the table widget "not applied" after the fix; the same investigator posted the same widget title twice.

## R12. Note kind (monorepo side, plus a recorded CLI follow-up)

- **Decision**: `libs/edge-consolidation` gains a fifth contribution kind, `'note'` (`CONTRIBUTION_KINDS`, `ContributionKind`); `contributionEvent(actor, at, 'note', body)` produces the SAME `edge.finding` event type as a finding (so every existing reader keeps working) with one additive marker, `contributionKind: 'note'`. The marker deliberately does not reuse `payload.kind`, which `base()` already uses for the participant kind (member/guest/agent). `messageRenderers`, `StatusPage`, `countFindings`, and the trail treat `contributionKind === 'note'` as a note (label "note", excluded from finding counts); without the marker, behaviour is unchanged. `EdgeService.contribute` accepts the new kind by virtue of the shared set. The CLI change (`landfall-cli/src/narrate.mjs:44`: the `note` tool sends `kind: 'note'` instead of `'finding'`) is recorded in `cross-repo-followup.md`; until it ships, notes keep rendering as findings exactly as today (spec US5 scenario 4).
- **Rationale**: the CLI is a separate public repo (feature 050); the monorepo side must land first, additively, per the established two-PR rhythm.

## R13. Question-to-answer link

- **Decision**: pure `answersFor(events)` in `apps/web/src/features/warroom/answers.ts`: for each `chat.message` with a `displayName`, find later `edge.finding`/note events whose `text` starts with `@<displayName>` (case-insensitive, name matched up to the next non-name character); the question bubble renders "answered by {name} · {time}" linking to that event's seq (scroll + flash, reusing the existing `data-seq` anchor approach used by attention focus). Ambiguity accepted per the spec's edge case.
- **Rationale**: the edge agent's real answer in Landfall 51 began "@jhonny re 'what is the issue?'" nine minutes after the auto-reply.

## R14. Testing approach

- Pure modules for every decision (`attribution`, `coalesceQueries`, `investigators`, `pins`, `canvasLayout`, `answers`, `statusOverlay`, `remediationStatus`) with unit tests under `apps/web`; component shape via `renderToStaticMarkup`; backend: unit tests for the 403 guard and displayName stamping in `incidents.controller.spec.ts` / `incidents.service.spec.ts` (existing spec files); `libs/edge-consolidation` test for `contributionKind` passthrough. No new integration suite: nothing changes at the database or migration layer.
