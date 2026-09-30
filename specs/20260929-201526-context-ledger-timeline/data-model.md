# Data model: Context tab as a Ledger timeline

No stored data changes. Everything below is a client-side, derived shape computed from projections
the room already loads: `GovernanceProjection` (`GET …/governance`), `VettingProjection`
(`GET …/vetting`), `AttentionProjection` (`GET …/attention`) and the incident events (for pins).

## LedgerLine (display only, `governance/ledger.ts`)

A discriminated union, one per line of the ledger, ordered oldest first by `at`, then `seq`.

| kind | fields | source |
|---|---|---|
| `item` | `key` (`refKey(item.ref)`), `at` (`item.proposedAt`), `seq` (`item.anchorSeq`), `item: ContextItem` | `view.items[]` where `state !== 'withdrawn'` |
| `withdrawn` | `key`, `at`, `seq`, `by: ActorDisplay` | `view.items[]` where `state === 'withdrawn'` (no statement, FR-005) |
| `divider` | `key`, `at`, `seq`, `label` ("Incident declared", or the stage name), `kind: 'declared' \| 'stage'` | `view.transitions[]` of those kinds |
| `pin` | `key`, `at`, `seq`, `label` (already gated) | `pinnedEntries(events, now, admission.admittedSeqs)` |
| `quiet` | `key`, `minutes` | inserted between consecutive lines ≥ 10 minutes apart |

Validation: a `quiet` line never starts or ends the list; two `quiet` lines are never adjacent.

## ItemView (display only)

What one item row needs, computed once per item per render of the view.

| field | meaning |
|---|---|
| `state` | `in-context` \| `waiting` \| `needs-you` \| `removed` \| `not-accepted` (from `ContextItem.state`, with `needs-you` when the item is in the needs-your-vote set, R3) |
| `stateWord` | "In context", "Waiting", "Needs your vote", "Removed", "Not accepted" |
| `trail.proposer` | `ActorDisplay` |
| `trail.voters` | distinct human `positions` excluding the author's implied (`byPosting`) vote and excluding the proposer's own owner, latest position per person: `{ by, position }` |
| `trail.outcome` | `accepted HH:MM` (from `entry.at`), `removed HH:MM` (latest `removals[].quarantinedAt`), `you`, `tool error`, or nothing |
| `needText` | for a waiting item, the rule as a sentence ("Needs 1 person other than pickjonathan"; "Needs 2 of 3 people in the room") |
| `challenge?` | `{ flags: {by, at, reason}[], toRemove, toKeep }` when the vetting item for `anchorSeq` is `flagged` (R1) |

## StoryStep (display only, `governance/story.ts`)

| field | meaning |
|---|---|
| `at` | ISO time; `undefined` only for the trailing `still-needed` step |
| `kind` | `proposed` \| `posting` \| `vote` \| `evidence` \| `verification` \| `accepted` \| `challenged` \| `removal-vote` \| `removed` \| `restored` \| `synced` \| `still-needed` |
| `actor?` | `ActorDisplay` (absent for `accepted`, `removed`, `synced`, `still-needed`) |
| `stance?` | `for` \| `against` (votes, evidence, removal votes: `concur` → against the item staying) |
| `text` | the sentence shown ("confirmed", "said not relevant", "Accepted into context", …) |
| `detail?` | reason, rule sentence or evidence summary |
| `counts` | `true` for human votes and the author's implied vote; `false` for agent evidence ("not counted") |
| `channel?` | `castVia` for votes, pull channel for syncs |

Ordering rule: by `at`, ties by the kind order in research R6.

State transitions an item can show in one row (from `ContextItemState`):

```text
waiting ──accepted──▶ in-context ──removed──▶ removed ──restored──▶ in-context
   │                      ▲
   ├──rejected/expired──▶ not-accepted
   └──withdrawn (author)─▶ withdrawn (line, no content)
```

## MemberSync (display only, from `RosterEntry`)

`{ member, leaseLive, agents: {label, channel, lastPullAt}[], status: 'current' | 'behind' | 'no-agent' }`.
The pill counts `current` among entries with at least one agent: "N of M agents up to date".

## UI state (component-local, not persisted)

| state | owner | notes |
|---|---|---|
| `open: Set<string>` | `ContextView` | item keys open; needs-you items open by default, toggles recorded as deviations from the default (today's pattern) |
| `filter` | `ContextView` | `all` \| `in-context` \| `waiting` \| `removed` |
| `rosterOpen`, `composerOpen` | `ContextView` | disclosures |
| per-row `reason`, `mode` (`idle` \| `reason` \| `admit` \| `challenge` \| `restore` \| `remove-vote`) | `ItemPanel` | survive refetch because rows are keyed by `refKey` |
| `seen` marker | `seen.ts` (localStorage) | unchanged |
| `selectedGovernanceRef` | `warroomStore` | unchanged type; now also set by the chat hand-off and the web `item` URL param |
