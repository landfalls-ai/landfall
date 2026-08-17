# Data Model: War-Room UX Repair Pass

No database change. Every durable entity is a timeline event; every UI entity is a fold over the timeline (plus one per-browser store).

## Timeline events (additive)

| Type | Actor | Payload | Meaning |
|---|---|---|---|
| `status.changed` (existing) | human | `{ status: 'resolved' \| 'open', note?: string, displayName (server-stamped) }` | Resolve / reopen. Already folded by `projectState`; `lib/incidentEnd.ts` freezes the clock on an ended status. |
| `widget.pinned` (new) | human | `{ sourceSeq: number, displayName (server-stamped) }` | The `edge.widget` at `sourceSeq` is shown on the shared canvas. |
| `widget.unpinned` (new) | human | `{ sourceSeq: number, displayName }` | Reverses the pin. Last event per `sourceSeq` wins. |
| `remediation.applied-externally` (new) | human | `{ sourceSeq: number, note?: string, displayName }` | The proposal at `sourceSeq` (`edge.action.proposed`, `agent.remediation.proposed` or `remediation.proposed`) was applied outside the room. Repeats collapse. |
| `edge.finding` (existing) | edge | `+ contributionKind?: 'note'` | Marker for a note; absent = finding (today's behaviour). |

Server rules: the four human-only types (`status.changed`, `widget.pinned`, `widget.unpinned`, `remediation.applied-externally`) are refused (403) when the principal is edge/guest-scoped; `displayName` is stamped from the session's user, overriding any client value (same as `chat.message`, #1305).

## Folds (client, pure)

- **Attribution** `{ displayName?, edgeAgentLabel?, kind? } → string` : `participantName()` then ` · {edgeAgentLabel}` then ` (guest)`.
- **InvestigatorRoster** `projectInvestigators(events, presence, nowMs) → RosterEntry[]` with `RosterEntry { humanActorId, agentInstanceId, displayName?, edgeAgentLabel?, kind?, state: 'present'|'away'|'left', lastActiveAt }`. Source: every `edge.*` event; state from live presence when present, else `left` if an `edge.participant.left` is the last lifecycle event, else `away`.
- **PinnedSet** `pinnedWidgetSeqs(events) → Set<number>`.
- **EdgeWidget (superseded)** `projectEdgeWidgets(events, humanActorId?) → WidgetVM[]` grouped by `humanActorId::title`; card = latest; `versions: WidgetVM[]` older, newest first; `sourceSeq` on each.
- **RemediationStatus** stage adds `'applied-externally'`; keyed by `remediationId` for `remediation.proposed`, and by `sourceSeq` for edge/agent proposals (`appliedExternally: Map<number, {by, note, at}>`).
- **QueryGroup** `groupChatRows(events) → (IncidentEvent | QueryGroup)[]`; a group holds ≥2 consecutive `agent.query` events.
- **Answers** `answersFor(events) → Map<questionSeq, {seq, displayName, at}[]>`.
- **FindingCount** `countFindings(events)`: `agent.finding` + `edge.finding` where `contributionKind !== 'note'`.
- **StatusOverlay** `overlayFindingCount(widget, n)`: replaces the `Findings so far: N` line of the `w-status` logView data.

## Per-browser store

`localStorage['lf.canvasLayout.<slug>.<incident>.<scope>']` where scope is `shared` or `sub:<humanActorId>`:
```json
{ "v": 1, "order": ["<cardId>", "..."], "size": { "<cardId>": { "h": 420, "span": 2 } } }
```
`applyLayout(cards, layout)` keeps saved order, appends unknown ids, ignores stale ids. Never sent to the server.

## Route

`?warroom=1&slug=…&incident=…&sub=<humanActorId>` (optional). Unknown `sub` opens the shared canvas with a short notice.
