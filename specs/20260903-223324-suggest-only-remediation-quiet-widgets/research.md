# Research: Suggest-Only Remediation and a Quiet Widget Indicator

**Feature**: `20260903-223324-suggest-only-remediation-quiet-widgets`
**Date**: 2026-09-03

Every claim below was checked against the live source on `dev` at `46f626ec` (the feature's
base), not against prose in older specs. File references are the ones a task will edit.

## R1. Where the noise comes from today (verified inventory)

The chat feed is `libs/warroom-ui/src/warroom/ChatStream.tsx`. `filterChatEvents()` (line 60
onward) is an opt-in allowlist; `renderMessage()` in `messageRenderers.tsx` renders each admitted
event. The rows this feature removes:

| Event | Producer | Renderer today |
|---|---|---|
| `agent.widget.requested` | `diagnosis.service.ts` (widget build start), `remediation-widget.ts:205`, `edge/edge.service.ts:263` (an edge member's code-finding widget, via `diagnosis/code-finding-widget-events.ts:23`) | "✦ building <title>…" block (`messageRenderers.tsx:463`) |
| `agent.widget.executed` | `diagnosis.service.ts`, `remediation-widget.ts:207`, `code-finding-widget-events.ts`, `chat-reaction.service.ts`, `edge/edge.service.ts:264` | "✦ Added <type> → <title>" chip that flashes the card (`:478`) |
| `edge.widget` | edge bridge (a companion's widget) | edge chip (`:821`) |
| `agent.remediation.proposed` | the agent's `proposal` port (`diagnosis.service.ts:615`), `chat-reaction.service.ts:417` | "Proposed remediation · needs approval" bubble with dry-run (`:491`) |
| `remediation.proposed` | `RemediationService.propose/proposeAsSystem` (human via REST, workflow action steps, and the agent's two track proposals promoted by `refreshRemediation()` in `diagnosis.service.ts:736`) | "Remediation proposed · needs human approval" bubble with Approve / Not yet / Run now (dry-run) / Mark applied externally (`:521`) |
| `edge.action.proposed` | CLI `propose_action` through the bridge | edge bubble "proposed remediation · needs approval" with the applied-externally mark (`:829`) |
| `remediation.approved` / `.executed` / `.failed` | `RemediationService.approve()/execute()` | system lines (`:707`, `:714`, `:721`) |

Counted on a real room (Landfall 148, app.landfalls.ai, 2026-09-03): nine widgets and two track
proposals produced eighteen non-conversation rows; the human conversation was four rows.

One more "(needs approval)" text sits outside the chat: the sub-investigation trail line in
`CanvasPanel.tsx:157` (`◇ proposed — … (needs approval)` for `edge.action.proposed`); it is
reworded with the rest.

**Decision**: the chat keeps `remediation.proposed`, `edge.action.proposed` and
`remediation.applied-externally`, each as one system line, and drops everything else in the table.
Directed-chat proposals are promoted too (`chat-reaction.service.ts:469-479` calls
`planRemediationRefresh`), so hiding `agent.remediation.proposed` loses nothing from the chat.
`agent.remediation.proposed` is hidden from chat because its text already reaches the room twice
elsewhere: the Investigation status widget's "Proposed fix" line (`status-widget.ts:26`) and the
post-incident record's agent contribution list (`libs/scribe/src/postmortem.ts:186`). Rendering it
as well is what made every suggestion appear twice.

## R2. Approve and execute: remove, but answer old clients clearly

`RemediationController` (`apps/core-api/src/remediation/remediation.controller.ts`) exposes
`POST proposals/:id/approve` (202) and `POST proposals/:id/execute` (202). `RemediationService`
holds two write adapters (`AwsRemediationAdapter`, `SimulationWriteAdapter`) and the guard
`canExecute` from `@landfall/remediation`. The released CLI (`external/landfall-cli` at v0.7.3)
ships `landfall remediation approve`, which calls the approve route.

**Decision**: delete `approve()`, `execute()`, both adapters, the corroboration-gate override, and
the `agent_action.approved` analytics capture. Keep the two routes registered but make them answer
`410 Gone` with `{ error: 'remediation_not_executable', message: 'Landfall suggests remediations
but does not approve or run them; apply the change outside Landfall and record it on the
Remediation widget.' }`, writing nothing. A route that vanished would give an installed CLI a bare
404 "Cannot POST", which fails FR-004's "clear message". The routes stay behind the same
`SessionAuthGuard` + `PoliciesGuard` so they leak nothing.

**Alternatives considered**: removing the routes outright (rejected: old binaries in the wild);
keeping approve as a no-op "acknowledge" (rejected: it is the approval lane by another name).

**Config**: `REMEDIATION_ALLOW_PROD` (`libs/config/src/config.schema.ts:269`,
`app-config.service.ts:180`) exists only for the AWS adapter and is removed with it.
`deploy/aws` does not set it (verified by grep), so no Terraform change.

**Pure library** `libs/remediation`: keep `types.ts` (event names are read by every reducer),
`events.ts` (`versionOf`, `proposedEvent`) and `state-machine.ts` (the reducer must still fold
historical approved/executed/failed events, FR-005). Delete `guard.ts`, `adapter.ts`,
`simulation-adapter.ts`, `aws-plan.ts`, `endpoint-guard.ts` and the `approvedEvent /
executingEvent / executedEvent / failedEvent` builders. The reducer gains one case:
`remediation.applied-externally` carrying `remediationId` sets `status: 'applied-externally'`;
`RemediationStatus` gains that member.

Consumers of the deleted pieces, each a task (found by the design review, not by the first
draft): `libs/remediation/test/remediation.spec.ts` (tests `canExecute`, the simulation adapter,
`selectAdapter`, `executedEvent`, the endpoint guard: rewritten as reducer tests),
`libs/dual-track/test/tracks.spec.ts:5,95` (imports `approvedEvent`: builds the historical
`remediation.approved` event inline instead), `apps/core-api/src/remediation/
remediation-propose-as-system.spec.ts:29-31` (constructor signature loses `config` and
`analytics`), `apps/core-api/test/integration/incident-lifecycle.integration-spec.ts:238-241`
(POSTs `/approve` expecting the corroboration gate's 400: becomes "approve answers 410 and the
timeline is unchanged"), `remediation.service.ts:28` (`@landfall/vetting` import used only by the
gate, removed with it), and stale comments in `remediation.module.ts:1-4`,
`libs/diagnosis-agent/src/model.mjs:30,36`, `workflow-step-runner.service.ts:224-229`.

**Analytics** (FR-010): `agent_action.approved` is a registered server event with funnel and
ownership mappings in `libs/product-analytics/src/{server-events.ts:52,112,144, funnels.ts:28,
issue.ts:39, ownership.ts:54}` and tests `test/ownership.spec.ts:56`, `test/redact.spec.ts:72`.
It is replaced in the registry by `remediation.applied_externally` (same funnel position,
captured in `incidents.service.ts` where the human-only append is stamped), so the funnel keeps a
live step rather than a dead one.

## R3. "Applied externally" becomes the only terminal state

Feature `20260817-095429` (FR-018) already records `remediation.applied-externally` as a
human-only timeline event through the generic append route (`HUMAN_ONLY_EVENT_TYPES` in
`libs/contracts/src/dto/incidents.ts:28`), keyed by `sourceSeq` (the proposal event's seq).
`deriveAppliedExternally()` in `libs/warroom-ui/src/warroom/remediationStatus.ts` folds it, and a
record naming a `remediationId` also flips that remediation (line 80). The client helper is
`markAppliedExternally()` in `libs/warroom-ui/src/api/incidents.ts:175`.

**Decision**: reuse all of it unchanged on the wire. The control moves from the chat bubble to the
Remediation canvas widget (R4). The client sends `sourceSeq` plus `remediationId` for track
suggestions so both the seq-keyed map and the reducer agree. No new endpoint.

## R4. The Remediation widget is the reading surface, and it carries the control

The widget body is server-rendered `lines` (`remediation-widget.ts` → `agent.widget.executed`
with `data.lines`, drawn by the log-view body in `libs/warroom-ui/src/widgets/bodies.tsx:121`,
which already treats `## ` prefixes as lane headers). It is rebuilt only when the diagnosis agent
runs `refreshRemediation()`, so it cannot know about an edge agent's later `edge.action.proposed`.

**Decision**: leave the server `lines` as the narrative (they contain no approval wording,
`libs/dual-track/src/widget.ts:25-51`; the only "needs approval" line is on the status widget,
R6), and add a client-side footer to the `w-remediation` card. Mechanism, corrected by the design
review:

- `WidgetCard` (`libs/warroom-ui/src/widgets/WidgetCard.tsx`) gains a `footer?: React.ReactNode`
  prop rendered after `.wg-body`. The existing `extra` argument of `widgetItem()` in
  `CanvasPanel.tsx:284` feeds `CardActions` in the head row and is not a footer; `widgetItem` passes
  `footer` only when `w.id === 'w-remediation'` (the id is hardcoded in warroom-ui; the constant in
  `libs/dual-track/src/widget.ts:10` is not importable, see next point).
- `libs/warroom-ui` cannot import `@landfall/dual-track` or `@landfall/remediation` at runtime:
  the path mapping in `tsconfig.base.json` is a typecheck-only fact; the lib's `package.json`
  lists no `@landfall/*` dependency, `apps/web/vite.config.ts` has no alias plugin, the jest config
  has no `moduleNameMapper`, and the lib's one existing `@landfall` import is deliberately
  `import type` (`api/warroom.ts:253-258`). So the footer derives its list in warroom-ui from the
  events it already has: `deriveSuggestions(events)` = the latest `remediation.proposed` per
  `track` (with its `seq`, `remediationId`, `version`, `description`, `insufficientEvidence`) plus
  every `edge.action.proposed` (seq, description, member), each with a state from the existing
  `deriveRemediationStatus()` / `deriveAppliedExternally()` in `remediationStatus.ts` (both kept;
  the first already folds `applied-externally` by `remediationId`, line 75-80, and the historical
  stages for old rooms).
- For each open suggestion, while the incident is open, the footer shows the "Mark applied
  externally" button (calls the host's `onMarkApplied(sourceSeq, remediationId?)`); applied ones
  show "applied externally by <member>"; historical `executed`/`failed` lanes show that label,
  read-only. This is the one place the button exists.

**Alternatives rejected**: refreshing the server widget on every edge proposal (adds a server
reactor to a widget that is otherwise agent-owned, and still leaves the control in the chat);
fetching `GET …/remediation/tracks` from the footer (adds a request and still lacks the proposal
event's `seq`, which the applied-externally record is keyed by); adding `@landfall/dual-track` as a
runtime dependency of warroom-ui (would drag `@landfall/remediation` in as well and change the
lib's dependency posture for one constant and one projection).

## R5. The widget-build indicator is derived, not recorded

`projectWidgets()` (`libs/warroom-ui/src/widgets/projectWidgets.ts`) already folds
`agent.widget.*` into per-widget status (`pending | rendered | no-data | failed`).
`CanvasPanel.tsx:380` derives a `building` skeleton the same way. `flashWidget()` on the store
scrolls to and glows a card by id.

**Decision**: a `WidgetBuildIndicator` rendered by `ChatStream` after the last row (before the
`wr-typing` line at `ChatStream.tsx:268`), computed from the full `events` prop the stream already
receives (`RoomPanel.tsx:125`, `WarRoomPage.tsx:382`). Derivation is **latest state per widget
id**, because `w-status` and `w-remediation` are re-upserted on every status change
(`diagnosis.service.ts:347-350`, `chat-reaction.service.ts:548-550`,
`remediation-widget.ts:205-208`), each time appending a fresh `requested` + `executed` pair for
the same id: `building` = ids whose latest event is `requested`; `added` = ids whose latest event is
`executed` (rendered or no-data); `failed` = ids whose latest event is `failed`; `newest` = the id
whose **first** `executed` seq is largest (so a refreshed status widget does not keep "winning").
Sub-investigation tabs count only `edge.widget` events for that member (the only widget events
carrying `payload.humanActorId`, stamped by `libs/edge-consolidation/src/events.ts:38-46`); the
`all` tab counts everything. Zero of each renders nothing, and the "Press Start investigation"
empty state (`ChatStream.tsx:201`) treats a visible indicator as content. Activation switches the
store's `view` to `canvas` first if the Context tab is showing (the canvas is unmounted there,
`WarRoomPage.tsx:404-457`), then calls `flashWidget(newest)`; `CanvasPanel.tsx:273-280` scrolls
an off-screen card into view. No event type is added, so historical rooms fold automatically
(FR-017) and the postmortem's widget list (`libs/scribe`) is untouched.

## R6. What else reads the removed lane (all verified, each becomes a task)

- `apps/core-api/src/demo/demo-auto-archive.service.ts:42` archives the guided demo on
  `remediation.executed`. A human append reaches it: `appendEvent` and `appendSystemEvent` both go
  through `appendInternal` → outbox → the `landfall.events.*.incident.*` subject the reactor
  subscribes to (`incidents.service.ts:263-305,413-424`). **Decision**: react to
  `remediation.applied-externally` on a demo incident instead; the wizard's `finish`/skip route
  (`demo.controller.ts:72`) is unchanged and remains the other exit (FR-011). The service has no
  spec today; one is added.
- `apps/core-api/src/diagnosis/chat-reaction.service.ts:316,456`: "proposed fix (awaiting
  approval)" and phase `'awaiting approval'` → "suggested fix (apply outside Landfall)" and
  `'fix suggested'`. `status-widget.ts:26` "Proposed fix (needs approval)" → "Suggested fix".
- Read-only connector and briefs (FR-008), every site verified: `libs/mcp-gateway/src/types.ts`
  `ProposedFixView` (:407-413, `status: 'awaiting-approval'`, `actionableIn: 'war-room'`) and
  `PendingDecisionView` (:431-442); `apps/core-api/src/mcp-gateway/incident-reader.ts:289`
  (`pendingApproval`), `:309` ("Proposed fix (needs approval)"), `:370`, `:447-448`
  (`approvedCount/executedCount`), `:739`, `:851`; `libs/mcp-gateway/src/brief.ts:474,571-572`;
  the connector instructions in `libs/mcp-gateway/src/tools.ts:217,354`;
  `apps/core-api/src/oncall/oncall-presence.ts:42` and `libs/oncall/src/channel-mirror.ts:49` (the
  Slack/Teams mirror text); `libs/diagnosis-agent/src/eval/assertions.mjs:15`; docs
  `integrations/ManagerConnector.tsx` and `integrations/Aws.tsx:230`. **Decision**: values become
  `'suggested'` / `'outside-landfall'`, counts become `appliedExternallyCount`, wording becomes
  "suggested fix (apply outside Landfall)"; field shapes otherwise stay.
  `libs/edge-consolidation/src/events.ts:102` stamps `needsApproval: true` on every
  `edge.action.proposed`: kept on the wire for old readers, documented as meaning "a human decides
  whether to apply it", no longer rendered.
- `apps/core-api/src/workflows/workflow-step-runner.service.ts:232` dry-run text "awaiting human
  approval" and `apps/web/src/features/workflows/WorkflowSettings.tsx:137` "Proposes an
  approval-gated action" → suggest wording. Proposals themselves stay (`proposeAsSystem`).
- `apps/core-api/src/edge/proposals.structural.spec.ts` T117 asserts the override field exists on
  the controller (line 169) and that no MCP tool name matches approve/override/execute (line 178).
  The first becomes "the controller exposes no approve or execute handler and no override"; the
  second stays.
- `libs/incident-sim/src/assertions/a1-corroboration-gate.ts` and `a3-second-opinion.ts` assert
  that no `remediation.approved` bypasses corroboration. With approvals gone they hold vacuously.
  **Decision**: keep them (they still guard historical runs and cost nothing); add a one-line
  header note.
- `apps/core-api/test/integration/remediation.integration-spec.ts` (propose → approve → execute)
  and `dual-track.integration-spec.ts:134` (approving one track does not approve the other) are
  rewritten: propose → list/tracks; approve and execute answer 410 and append nothing; applied
  externally flips exactly one lane.
- `libs/warroom-ui/src/warroom/remediationStatus.test.ts` cases 1 to 6 test stages that no longer
  render; they are replaced by reducer tests in `libs/remediation` and the applied-externally
  cases stay.
- Channel mirror (`oncall/channel-mirror.service.ts:82`) mirrors `agent.remediation.proposed` into
  the bound chat channel; its `drafted-awaiting-approval` outcome at line 309 is the **comms**
  approval gate (a human approves and sends a stakeholder message), which is out of scope and
  stays. Likewise every "approve" on the docs site's Slack/PagerDuty/GitHub integration pages is
  the comms or connection flow, not remediation; only `GettingStarted.tsx:178`,
  `ClaudeCode.tsx:157-188`, `DocsIndex.tsx:79` and `integrations/ManagerConnector.tsx` change.

## R7. Governing text

- Constitution v1.5.0 Principle V ("approval gate with a dry-run preview before execution").
  Redefining a principle is MAJOR under its own versioning rule. **Decision**: v2.0.0, Principle V
  becomes "Agents suggest; humans apply outside Landfall": Landfall records suggestions and the
  human's applied-externally statement, never approves or runs a change, and keeps the comms
  approval gate (drafts are sent only after a human approves) as the one approval that exists. Sync
  Impact Report lists this plan and the docs/goals edits below. Done first so the plan's
  Constitution Check passes against the amended text rather than recording a deviation.
- `docs/strategy/PROJECT_GOALS.md:64` ("the approval gate is permanent"), `docs/strategy/PRODUCT_PLAN.md` at lines 59, 151,
  197, 245, 249, 352, 364, 380 (approval gate / execute wording; §6 bullet and §11 decisions among
  them), and CLAUDE.md at lines 210, 224, 241 are reworded in the same task. The Sync Impact
  Report is the leading HTML comment, newest first, with `Version change`, `Bump rationale`,
  `Templates & docs reviewed for consistency` and `Known gap` lines
  (`constitution.md:1-75`); no template under `.specify/` quotes Principle V, so none changes.
  `docs/strategy/COMPETITIVE_LANDSCAPE.md` is a market reference and is left as written.
- Beacon default instructions: `libs/diagnosis-agent/src/system-prompt.mjs:47-57` ("a human
  approves it; you never execute anything") and `tools.mjs:334-340,395` (tool description and
  return string). Served to Settings → Beacon by `agent-definition.service.ts:29` as
  `BASE_INSTRUCTIONS`, so the page updates with no UI change.

## R8. CLI follow-up (other repository, Go)

`external/landfall-cli/internal/cli/remediation.go` (`landfall remediation approve`),
`internal/tools/tools.go:210-212` (propose_action description and "awaiting human approval"
narration), `internal/tools/instructions.go:55` and `internal/bridge/classify.go:24-26`
("approval-gated act"). Second PR in `landfalls-ai/landfall-cli`, after this feature reaches
`dev`; until then the 410 from R2 gives the old command a correct message. Not in this repo's
tasks beyond the note.

## R9. Working-tree isolation for this feature

Another session was switching branches in the main checkout while this feature was being
specified (the spec commit briefly landed on local `dev`; corrected, never pushed). This feature is
implemented in its own worktree at `~/WorkSpace/landfall-worktrees/20260903-223324-…`, the
repository's existing convention for parallel features.
