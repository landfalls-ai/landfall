# Quickstart: Main-Context Governance Visibility

How to see every user story working locally, end to end, with real components and no mocks of
Landfall's own services. Assumes `README.md`'s baseline: `pnpm install && pnpm dev:up &&
pnpm nx run persistence:db:generate`.

## 1. Environment
```
ADMISSION_GATE_ENABLED=true        # now the default; set explicitly only to override
```
After migration `0053`, every local organization has `admission_policy.mode = 'on'`. Confirm from
the org's Settings → Governance tab (the mode selector shows *Enforcing*).

## 2. Run
```
pnpm nx serve core-api
pnpm nx serve web
```
Open the app, declare an incident (or run the harness:
`pnpm nx run diagnosis-agent:local-harness -- --scenario=<key>`, one invocation at a time per
`CLAUDE.md`). The war room canvas shows the **Main context** widget at the top: status line
(`0 in context · 0 waiting · 0 removed`), an empty waiting list, and the timeline strip with the
declaration point.

## 3. US1 — a finding waits, and is voted in
Stage a finding as a member from the Context tab's "Propose to main context" input, or from a
joined agent through the real MCP tools (`mcp__landfall__join_war_room` with the room's
`/j/<code>` link, then `share_with_room`). **Agent shares go through the gate since feature
20260904-095747 (D1)**: a plain finding is proposed as an observation, a hypothesis as a causal
claim, the agent's stated confidence rides as a signal, and other agents receive the share only
once it is admitted (members see it in the feed with a "waiting for the room" badge). Before that
feature an agent's share bypassed the gate entirely (verification-2026-09-04.md, D1). The item
appears under **Waiting** with proposer ("<agent> (agent) via <human>"), stated confidence, bar
("needs 1 corroboration, one human") and tally.
Open the room as a second member (a second browser profile, or the guest join link) and press
**Relevant** on the item. The tally updates in both browsers within a second; the item moves to
**In context** with its entry time.

## 4. US1 — a proposal waits, and reaches majority
From a joined agent, `POST …/edge/proposals` (or the Edge panel's *Propose*). The widget lists it
with kind *proposal*, bar "2 of 3 joined humans", and the agent's signal shown as evidence, not a
vote. Vote from two browsers; the widget shows *accepted* and the timeline strip gains a point.

## 5. US2 — history
Click any in-context item → **History**: entry time, reason (`bar-met` / `majority` /
`grandfathered`), each voter with position and reason, each verification with outcome and time,
proposer. For an item that entered before the migration, the reason reads *grandfathered*.

## 6. US3 — pulls
Have a joined agent call `get_brief` or `get_updates` (real MCP tools). The item's **Pulled by** row
shows the member, channel *agent session*, and the time. In the roster, that member is *current*;
the member whose agent has not fetched since the last change is *behind* with "last pull 4m ago";
a member with no agent shows *no agent bound*. Fetch again without any main-context change: no new
pull row (dedupe). Run the Edge companion (`apps/edge`) and let it hydrate: channel reads
*edge companion*.

## 7. US4 — voted out after entering
On an in-context item press **Flag** with a reason, then from a second browser press **Vote out**:
the reason field is required (the button is disabled until filled). After the quorum (default 2
concurring, one human), the item moves to **Removed** with flagger, voters, reasons and time; its
history shows both trails. The agent that pulled it receives the retraction on its next
`get_updates` (mode *next interaction*) or as an interrupt (mode *always interrupt*; *urgency
routing* interrupts only the investigator who authored, corroborated or holds the line). Change
the mode in Settings → Governance and repeat; the audit view shows `governance.settings.changed`.
Press **Restore**: the item returns with the restoration appended to its history.

## 8. US5 — timeline strip
The strip shows declaration, stage advances (via the existing stage control), and every
entered/removed/restored point. Clicking a point opens that item's history. A change made in
another browser appears without refresh.

## 9. Post-incident record
Open the incident's post-incident record: the **Main context** section lists every item with its
entry trail, pulled-by list and removal trail; withdrawn items appear as a count. Export to
markdown: the same section, same content, redaction applied.

## 10. Tests to run
```
pnpm nx test vetting                    # governance projection, vote reason, closeness ordering
pnpm nx test context-frame              # fifth interrupt rule, awaiting-decision brief
pnpm nx test warroom-ui                 # protected lane, widget rendering, realtime cache map
pnpm nx test scribe                     # main-context section, determinism
pnpm nx test core-api                   # pull dedupe, flaggable types, settings, unroutable
pnpm nx run core-api:test:integration   # pulls on frame/delta/events, migration 0053, isolation
pnpm nx run web:build && pnpm exec playwright test --config apps/web/playwright.config.ts governance tour
                                        # T076: the Context tab end to end against the real bundle, API stubbed
```

## 11. Deployed-dev browser pass (2026-09-03, design revision, PRs #2162 / #2163)
Recorded here because §3–§9 were written for the pre-revision widget and the two-profile / MCP
steps need a human. What was checked, and how:

- **Real bundle, stubbed API (Playwright, `governance.e2e.ts`)**: Context tab inside the shell
  (header + chat present); both waiting items open with vote buttons, no click; a vote POSTs
  `position: corroborate` and the refetched view moves the item to a green *entered* point with
  the tally `2 for · 0 against`; a closed card opens on click, its record disclosure shows the
  history, *Vote out* stays disabled until a reason is typed; the legend dims rather than removes;
  the canvas has no governance row and the header chip navigates to the tab; Postmortem renders in
  the shell with its note and actions in the tab strip.
- **Deployed (`app.landfalls.ai`, the operator's signed-in session; use this host, not
  `dev.landfalls.ai`), real data, 2026-09-03 after #2163 deployed**: Landfall 148
  (`core-api-db-cpu-high`, open, one item waiting on the operator). Canvas: one incident header
  row (LIVE, id, status, stage, "1 waiting on you", elapsed, mic, Share, muted "Investigation
  complete", Resolve) and the tab strip with "built by the agent · 2 widgets"; no main-context
  row. Context: status line `0 in context · 1 waiting · 0 removed`, legend `Entered 0 · Removed 0
  · Waiting 1 · Lifecycle 5` matches; three stage points, a withdrawal, the waiting finding OPEN
  with its statement, `finding · corroborated · raised by Diagnosis Agent`, the bar, `1 for · 0
  against`, Relevant / Not relevant; the record disclosure shows jhonny's position and the
  history; spotlighting *Waiting* dims the lifecycle points. Postmortem, Comms and Status render
  inside the same shell with their note and actions in the tab strip. Found and fixed: a
  withdrawn point read "Withdrawn —" because the server strips a withdrawn statement (FR-012).
  Deliberately NOT done on real data: casting the operator's vote. Still unverified by a human:
  the second-browser realtime tally (§3/§7) and the MCP pull (§6). [x] single-browser pass

