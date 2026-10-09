# Research: Context tab as a Ledger timeline

Every decision below was checked against the source at `origin/dev` 4f145cdd (2026-09-29). File
references are repo-relative.

## R1. Where an open challenge on an in-context item comes from

**Decision**: read it from the room's vetting projection (`useVetting` →
`VettingProjection.items[]`), matching `ContextItemVetting.targetSeq === ContextItem.anchorSeq`,
and treat `state === 'flagged'` as "a challenge is open". Show `flags[]` (who, when, reason) and
`tally.concur` / `tally.dissent` as "N to remove · M to keep".

**Rationale**: `GovernanceProjection` exposes `RemovalTrail` only after a removal
(`quarantinedAt` is required on `RemovalTrail`, `libs/warroom-ui/src/api/governance.ts`), so a
challenge that has not yet removed the item is invisible in the governance view. The vetting fold
(`libs/vetting/src/vetting.ts`, `projectVetting`) already carries it, and `useVetting` shares its
cache key (`['vetting', slug, incident]`) with every other vetting consumer in the room, so reading
it adds no request inside the war-room shell.

**Limit**: the vetting item carries counts, not per-voter stances, so the ledger cannot show the
viewer's own current stance on an open removal vote as a pressed button. It shows the counts and
lets the viewer vote again (latest vote replaces the previous one, `vetting.ts` `votes.set`).

**Alternatives considered**: extending `GovernanceProjection` with an open-challenge field (a server
change the spec says is unneeded); inferring from `transitions` (they record decisions, not open
challenges).

## R2. What "Start a removal vote" must send

**Decision**: a new governance action `challenge(anchorSeq, kind, reason)` that calls the existing
`flagContext` and then, when the flag succeeds, the existing `voteContext({stance:'concur', reason})`.
On the viewer's own claim it sends only the flag and is labelled "Retract it".

**Rationale**: in `projectVetting` a `context.flagged` event pushes a flag but adds no vote; only
`context.voted` events enter the tally, and `decideQuarantine` (`libs/vetting/src/policy.ts`)
removes an item when `net ≥ threshold` (default 2) and at least `minVoters` (default 2) distinct
concurring voters include a human. Today a person who presses "Flag" has not voted to remove, which
is the confusion the operator described. A flag whose actor is the item's poster is a
self-retraction and quarantines at once (`policy.ts` line 39; `vetting.service.ts` `flag()` sets
`selfRetraction` when `posterId === humanActorId`), so the author's version removes the item
immediately and must say so.

**Alternatives considered**: keeping Flag and Vote out as two buttons (the thing being fixed); one
new server route that does both (a server change for a two-call client sequence).

## R3. The needs-your-vote strip

**Decision**: findings from `useAttention(slug, incident).votesAwaited` (the exact set
`useContextTabBadge` counts), mapped to governance items by `claimSeq === ref.seq`; plus waiting
proposals where `viewerPosition(item, viewerHumanActorId)` is undefined and the item is not the
viewer's own. Rows in the strip start open in the ledger too. The tab badge is unchanged.

**Rationale**: the attention projection (`libs/vetting/src/attention.ts`) covers staged claims
only; a proposal awaiting the viewer's vote has always been visible only by opening it. Adding
proposals to the strip is additive and does not change what the badge means. Recorded as a
difference, not hidden: the badge can read 1 while the strip lists 2.

## R4. The chat hand-off and item links

**Decision**:
- `onReviewStaged` in `ChatStream`/`RoomPanel`/`messageRenderers` gains the claim seq:
  `onReviewStaged?: (claimSeq: number) => void`. `StagedPlaceholder` already renders per claim row,
  so the seq is in hand. The two hosts (`apps/web/src/pages/WarRoomPage.tsx:606`,
  `apps/edge/src/panel/ui/pages/IncidentPage.tsx:378`) call
  `useWarroomStore.getState().setSelectedGovernanceRef({ kind: 'finding', seq })` before navigating.
- `ContextView` reacts to `selectedGovernanceRef`: opens that row, scrolls it into view, focuses it.
- Web deep link: `href.context(slug, incident)` plus `&item=finding-<seq>` or
  `&item=proposal-<id>`. `WarRoomPage` parses `item` on mount (it already reads `widget` from
  `window.location.search`, line 176) and sets the same store ref.
- `ContextView` takes an optional `itemLink?: (ref) => string`. The web host supplies an absolute
  URL; Edge supplies none and the control is omitted (its `href.context` builds an internal panel
  route, `apps/edge/src/panel/ui/main.tsx:76`, which is meaningless outside Edge).

**Rationale**: today `selectedGovernanceRef` is only ever set from inside `ContextView` itself; the
chat's link only switches tab.

## R5. Naming and drawing people and agents

**Decision**: one helper `actorLabel(a: ActorDisplay)` in `governance/format.ts` and one component
`ActorMark` in `governance/`, mirroring the chat's anatomy
(`libs/warroom-ui/src/warroom/messageRenderers.tsx` header comment, `.wr-avatar--round|--square|
--beacon` in `warroom.css`):
- person: round initials, background `agentColor(humanActorId)`;
- Beacon (`kind === 'agent'`, no `agentLabel`, no `viaAgent`, `displayName === AGENT_NAME`): square
  `AgentMark avatar`;
- other agent: square in the owner's colour, label `<owner>'s <agent>` where owner is `displayName`
  and agent is `agentLabel` (the edge-agent shape `proposerLabel` documents), or owner is `viaAgent`
  and agent is `displayName` when `viaAgent` is set.

`actorName`/`proposerLabel` stay exported for their other callers but the governance components stop
using them. Initials come from `lib/format.initials`.

**Alternatives considered**: "<agent> for <person>" (the review mockup's wording) was dropped in
favour of the chat's existing "<owner>'s <agent>" so one person sees one naming across the room.

## R6. The story fold

**Decision**: a pure `buildItemStory(item, challenge?)` in `governance/story.ts` returning ordered
`StoryStep[]` (see data-model.md) from `proposedAt`, `positions`, `signals`, `verifications`,
`entry`, `removals`, `pulls` and, for an in-context item, the open challenge from R1. Sorted by time,
ties broken by a fixed kind order (proposed < posting < vote < evidence < verification < accepted
< flag < removal vote < removed < restored < synced). Pulls fold into one `synced` step listing each
member's agent once with its latest pull. Entry reasons reuse `entryReasonText` from
`ItemHistory.tsx`, reworded to sentences. It replaces `ItemHistory` and the `Positions`/`Signals`
blocks of `ItemList.tsx`.

## R7. What the ledger contains and in what order

**Decision**: a pure `buildLedger(view, pinned, now)` in `governance/ledger.ts`:
- one `item` line per `view.items[]` entry, at `proposedAt` (withdrawn items become a `withdrawn`
  line with no statement);
- a `divider` per `transitions[]` entry of kind `declared` or `stage`;
- a `pin` line per `pinnedEntries(...)` result (unchanged gating, `governance/pinned.ts`);
- a `quiet` line between consecutive lines whose times differ by 10 minutes or more;
- oldest first by time, then seq.
`transitions` of kind entered/removed/restored/rejected/withdrawn no longer produce lines; they are
already represented inside the item's story. `buildTimelineEntries`, `TONES`, `toneOf`,
`countByTone` and the spotlight go away with the legend.

## R8. The rename

**Decision**: change human-visible string literals only; identifiers, comments, log lines, event
names, test names and historical `specs/` stay. Surfaces, from `grep -rniE "main context"`:
`libs/warroom-ui/src/governance/*` (rewritten anyway), `warroom/ChatStream.tsx` (staged-claim
copy), `warroom/CanvasPanel.tsx`, `governance/status.ts`, `AutonomousModeBanner.tsx`, `libs/org-ui/src/admin/{AdminAdmitConfig,
RetractionDeliveryConfig,AdmissionPolicyConfig}.tsx`, `libs/org-ui/src/lib/plainLabels.ts`
(`'in main context'`), `libs/org-ui/src/pages/{OrgDashboardPage,PostmortemPage}.tsx`,
`libs/org-ui/src/features/grandbo/GrandboPage.tsx`, the server refusal in
`apps/core-api/src/vetting/vetting.service.ts:177` and its assertion in `vetting.service.spec.ts`,
and the docs pages (`apps/docs/src/pages/architecture/MainContext.tsx`, `Concepts.tsx`,
`DocsIndex.tsx`, `Stakeholders.tsx`, `OrgMemory.tsx`, `nav.ts`). Each file is checked literal by
literal during implementation; a literal that turns out to be agent-facing (tool descriptions,
`get_brief` text) is left and listed for the CLI/agent follow-up.

Docs route: add `/architecture/shared-context` as the page's path in `nav.ts` and `App.tsx`, keep
`/architecture/main-context` mapped to the same component so existing links work (the docs router
is a path→component map, `apps/docs/src/App.tsx:123`).

## R9. Keyboard

**Decision**: one `onKeyDown` on the ledger list; J/K move focus between item-row buttons (roving
`tabIndex`), Enter toggles (native button), E toggles all. Ignored when the event target is an
`input`, `textarea`, `select` or `[contenteditable]`, or when a modifier is held.

## R10. Performance with 50+ items

**Decision**: `LedgerRow` is `React.memo` with primitive/stable props; the open panel renders only
when open; `buildLedger` and `buildItemStory` are memoised on the view object. The previous
`ItemRow` already met FR-009's 50-row bar with the same pattern.

## R11. What happens to existing tests and test ids

**Decision**: `ContextView.test.tsx`, `ContextTimeline.test.tsx`, `ItemList.test.tsx` and
`ItemHistory.test.tsx` are rewritten around behaviour; `pinned`, `seen`, `format`, `useGovernance`,
`PullRoster` tests keep passing. Test ids kept on their new homes: `context-view`,
`governance-status`, `gate-notice`, `governance-notice`, `tally` (the vote trail's accessible
summary), `vote-effect`, `vote-error`, `admin-admit`, `removal-summary` (the removed step's reason),
`row-detail`, `pull-roster`, `propose-form`, `autonomous-mode-banner`, `governance-settings`,
`context-timeline`, `context-timeline-empty`. Removed: `context-legend` (legend removed).

## R12. Styling

**Decision**: stay on the design-system tokens (`libs/warroom-ui/src/ds/tokens.css`: `--t1..3`,
`--gn`, `--rd`, `--hair`, `--bd`, `--sf2`, `--acdim`, `--mono`) inside `governance.css`; no new
tokens. Layout width follows `--page-pad-x` like `.wr-context`. The review artifact's mockup CSS is
the reference, not copied wholesale.

## Revision after the senior design review (2026-09-29)

The review (a more capable model, run against the live source) raised 5 must-fix and 11 other
findings. Every one was checked and folded in; nothing is deferred silently.

1. **Open challenge (R1, must-fix).** `state === 'flagged'` is wrong: the vetting fold sets
   `flagged` only from `clean` (`libs/vetting/src/vetting.ts`), a restored item stays `restored`
   when flagged again, `flags[]` keeps every pre-removal flag, and Keep votes never clear a flag.
   **Now:** an in-context item has an open challenge when its vetting entry is not `quarantined`
   and has flags raised after the latest `history[]` entry with `state === 'restored'` (or after the
   latest removal); only those flags are shown. Counts come from `votes` since that point (the
   vetting route already returns `votes` and `history`; the web client's `ContextItemVetting` type
   gains both as optional fields). A challenge the room keeps stays visible with its counts.
2. **Self-retraction (R2, must-fix).** A proposal's anchor (`proposal.decided`) carries no
   `humanActorId`, so a proposer's flag is never a self-retraction. **Now:** "Retract it" (flag
   only) is offered on the viewer's own **findings** only; an own proposal uses the ordinary flag
   plus vote. FR-016 amended.
3. **Actor names (R5, must-fix).** The server's `displayOf` (`libs/vetting/src/governance.ts`)
   always sets `agentLabel` for agents and never `viaAgent`; Beacon's claims are stamped
   `displayName: 'Diagnosis Agent'` with no `humanActorId`; connector agents carry the owner's name
   as both `displayName` and label. **Now:** `actorLabel`: Beacon when `kind === 'agent'` and
   (no `humanActorId` or `displayName` ∈ {Diagnosis Agent, diagnosis-agent, Beacon}), mirroring
   `isCentralAgentClaim` (`warroom/authorKey.ts`) → "Beacon"; another agent → "<displayName>'s
   <agentLabel>", or "<displayName>'s agent" when the label is missing, equals the name, or is
   `agent`; a person → `displayName`. The `viaAgent` branch is dropped and the fixture's Beacon is
   made realistic. The author's implied vote on an agent's claim names the owner (`displayName`).
4. **Marked invalid (R6/R7, must-fix).** A demoted (or decayed) finding comes back as `'waiting'`
   with `entry` still set and no `removals[]`; the only record is a `transitions[]` row of kind
   `removed` whose seq matches no `removals[].quarantinedAtSeq`. **Now:** `buildItemStory` takes the
   item's own transitions; such a row becomes a "Marked invalid, back to waiting" step, and the trail
   reads "returned HH:MM". An expired finding has no signal in the projection; the spec's "Not
   accepted" case is narrowed to proposals and the gap recorded.
5. **Restore reason (must-fix).** `removalsFor` hard-coded `restored.reason: ''` because
   `QuarantineDecision` had no reason, although `context.restored` / `context.override` carry one.
   **Now:** `QuarantineDecision.reason?` is set from the event in `projectVetting` and read by
   `removalsFor`. A pure-lib change; no route, event or migration. Covered by
   `libs/vetting/test/governance.spec.ts`.
6. **Removal votes repeated (should-fix).** `RemovalTrail.votes` is the item's whole vote list on
   every removal. **Now:** each removal shows only votes cast between its flag and its removal, and
   a vote already shown is not shown again.
7. **Synced step labels (should-fix).** `PullSummary` has no agent label. **Now:** the story takes a
   `agentInstanceId → label` map built from `roster[].agents[]`.
8. **Viewer unknown (should-fix).** `votesAwaited` is computed for the session subject regardless of
   `viewerHumanActorId`. **Now:** the strip renders only when the host passes a viewer id; the edge
   case in the spec says so.
9. **More literals (should-fix).** Added to the rename: `governance/seen.ts` (banner text and its
   test), `governance/status.ts`, `governance/PullRoster.tsx`, `libs/scribe/src/{export,postmortem,
   types}.ts` (the postmortem export's "Main context" heading and sentences), and the docs quote
   in `OrgMemory.tsx`, which follows scribe's string. Agent-facing text stays.
10. **Tests (should-fix).** `apps/web/test/e2e/governance.e2e.ts` (not in CI, the deployed
    walkthrough's script) is rewritten with the tab; `status.ts` stops importing `ItemSection` from
    `ItemList`; the roster keeps `gov-roster-row` and its agent line so `PullRoster.test.tsx` holds.
11. **Half-done challenge (should-fix).** Client-side reason check against the server's rules
    (non-empty after trim, 500 characters); a refused second call reads "Challenge recorded; your
    vote to remove was not: <server message>".
12. **Withdrawal time (should-fix).** The withdrawn line uses the `withdrawn` transition's time, not
    the proposal time.
13. **Hand-off constraints (note).** Read `item` in a state initializer like `pendingWidget`; make
    the scroll-and-open effect depend on both the selected ref and the view, so a ref set before the
    view loads still resolves. Edge also exposes `webBase()`, but its routes are panel routes; Copy
    link stays web-only (FR-019 permits omission).
14. **Restored outcome and agent voters (note).** A restored in-context item's trail reads
    "restored HH:MM". Other people's agents' positions show in the trail as agent marks.
15. **Need text (note).** "Needs N more" is `bar.corroborators` minus distinct supporters other than
    the author; open contests are named ("1 said not relevant").
16. **Process (note).** The rename (US6) landed during the review in commit 6171a067; plan.md
    records it. Constitution is v2.2.1.
