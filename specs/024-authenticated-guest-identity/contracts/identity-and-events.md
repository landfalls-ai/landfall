# Contract — Participant Identity, Presence, Attribution & Widget Build Events

## Presence / summary payloads (add name + kind)

`GET /o/:slug/incidents/:incidentId/edge/presence` and `.../summary` responses (and their web types
`Presence`/`Activity` in `apps/web/src/api/warroom.ts`) gain:
```
displayName: string          // REQUIRED, never empty, never a UUID
kind:        'member' | 'guest' | 'agent'
initials:    string          // derived (also computable client-side)
agentLabel?: string          // agent-instance sub-label
// humanActorId / agentInstanceId remain as internal keys, NOT for display
```
Server resolves `displayName`/`kind` per `data-model.md#2` (members live from `User`; guests/agents from the join event carried forward by the projection).

## Rendering rule (web, all surfaces)

Every place that currently prints `humanActorId` as a label MUST switch to `displayName` + an initials avatar (`initials(displayName)` + `agentColor()`):
- `features/warroom/PresenceStrip.tsx`, `CrewFilter.tsx`, `messageRenderers.tsx` (human/edge bubbles, join lines — drop the `member ${id.slice(0,8)}` heuristic), `CanvasPanel.tsx` (sub-investigation tiles),
- `pages/StatusPage.tsx` (Live investigation feed / Findings), `pages/PostmortemPage.tsx` (participants),
- CLI: `libs/edge-bridge/src/live.mjs:describeEvent` and `tools.mjs:formatEvent` print `displayName`, not the UUID.

Guests show a **guest badge**; two identical names are disambiguated by the stable `agentColor()` + badge.

## Postmortem (`libs/scribe`)

`ParticipantSection` gains `displayName` + `kind`; `buildPostmortem` populates them via the same resolution. The participant sections list every member/guest/agent by name (FR-018), including the central Diagnosis Agent.

## Widget build lifecycle (events → UI)

No new event types required — reuse existing timeline events:
- `agent.widget.requested` / `agent.widget.codegen` / `agent.widget.validated` → widget shown as **building** (skeleton) on canvas; a chat narration line: `✦ <agentName> is building "<title>" — running <tool/query>…` (text only from real event fields; no fabricated code).
- `agent.widget.executed` → **rendered** with data; existing chat line `✦ Added <type> → "<title>"`.
- `agent.widget.failed` → skeleton cleared; failure noted in trail.
- `edge.widget` (edge agents) → same building→rendered treatment on the participant's sub-investigation dashboard.

Web changes: admit `agent.widget.requested`/`codegen` into `ChatStream`'s filter; add renderer case(s) in `messageRenderers.tsx`; style `WidgetCard` `pending` as a skeleton/shimmer; if a distinct `'building'` `WidgetStatus` is added, thread it through `widgets/types.ts`, `projectWidgets.ts`, and `useLiveWidgets.ts`.

## Chat panel layout (client-only contract)

`warroomStore` gains `chatLayout { collapsed: boolean; width: number; x: number; y: number }` with setters; persisted to `localStorage` per the `theme.ts` idiom (key e.g. `landfall.warroom.chatLayout`). Values are clamped into the viewport on load and on window resize. No server contract.
