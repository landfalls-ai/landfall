# Contract — Agent Chat Reply & Live Status Widget

## `agent.message` event (the reply)

Appended by the reactor via `appendSystemEvent` (actor `diagnosis-agent`):
```
type: 'agent.message'
payload: {
  text: string                 // the answer shown in the chat
  provenance?: string[]         // resources/findings the answer draws on (required for any claim)
  inReplyToSeq?: number         // the human chat.message this answers
  at: string
}
```

### Web rendering
- `apps/web/src/features/warroom/ChatStream.tsx` — admit `agent.message` into the chat stream filter (and into a member's sub-tab view when relevant).
- `apps/web/src/features/warroom/messageRenderers.tsx` — add a `case 'agent.message'` rendering it with the existing **`AgentBubble`**, attributed to the named agent (feature 024), showing the text and a small provenance line when present.
- Realtime: the existing socket fan-out delivers `agent.message` to the room live (no new plumbing).

## Read-only investigation during a reaction (US2)

When answering needs fresh data, the reaction turn uses the feature-004 **read-only** ports and emits, as today:
- `agent.query` (narrated activity), `agent.finding` (+ provenance), `agent.hypothesis.raised`, and — if warranted — `agent.remediation.proposed` (**propose-only**, needs human approval).
No write/execute port is reachable from a reaction.

## Live status widget (US3) — reuse feature 024 `w-status`

A shared `upsertStatusWidget(slug, incidentId, status)` (extracted from the feature-024 diagnosis run) is called at the end of each reaction:
- emits `agent.widget.requested { widgetId:'w-status', widgetType:'logView', title:'Investigation status' }` once, then
- `agent.widget.executed { widgetId:'w-status', type:'logView', status:'rendered', data:{ lines:[ phase, findings, current hypothesis, proposed fix, updated-at ] } }` on each meaningful change.
- Same `widgetId` ⇒ the canvas **upserts** the one card (no duplicate); skip emitting when nothing meaningful changed (no churn).

## Acceptance

| Given | When | Then |
|---|---|---|
| a human question in an open incident | the agent reacts | an `agent.message` reply appears in chat (agent bubble, named, provenance) within ~10s |
| the reaction finds new data | it completes | `agent.finding`/`hypothesis` (provenance) posted; `w-status` shows the latest state |
| several reactions change state | over time | the single `w-status` widget reflects the latest — never a second status card |
| the agent concludes a fix is needed | it responds | it PROPOSES a remediation (human approval) — never executes |
