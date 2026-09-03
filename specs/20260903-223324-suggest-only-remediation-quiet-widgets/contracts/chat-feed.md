# Contract: war room chat feed after this feature

Applies to `libs/warroom-ui/src/warroom/ChatStream.tsx` (`filterChatEvents`) and
`messageRenderers.tsx` (`renderMessage`). Both hosts (the web app and the Edge panel) consume it.

## Events admitted to the feed

| Event | Rendering |
|---|---|
| `chat.message`, `agent.message`, `agent.query` groups, `agent.finding`, `agent.hypothesis.raised`, `claim.staged` (admitted only), `agent.run.*` | unchanged |
| `remediation.proposed` | **one system line**: `✦ Beacon suggests (<track label>): <description> · Remediation widget`, or `<workflow name> suggests…` for `origin: 'workflow'`, or `<member> suggests…` for a human proposal. Activating the line flashes the `w-remediation` card. No buttons. An `insufficientEvidence` / `(no action)` proposal renders `✦ Beacon has no evidence-backed fix to suggest yet`. |
| `edge.action.proposed` | one system line: `◆ <member> · <agent> suggests: <description>`, same activation. No buttons. |
| `remediation.applied-externally` | system line, unchanged: `✓ <member> recorded that suggestion #<seq> was applied externally` |
| `status.changed`, `stage.changed`, `workflow.finding`, `widget.pinned/unpinned`, `oncall.escalation.*`, edge participant/finding/query/hypothesis | unchanged |

## Events no longer admitted (still on the timeline, still parsed)

`agent.widget.requested`, `agent.widget.executed`, `edge.widget`, `agent.remediation.proposed`,
`remediation.approved`, `remediation.executing`, `remediation.executed`, `remediation.failed`.

## Widget-build indicator

Rendered by `ChatStream` after the last row, at most one per feed view, from
`deriveWidgetBuild(events, subTab)`:

- `building > 0, added = 0`: `✦ Beacon is building 3 widgets…`
- `building > 0, added > 0`: `✦ 2 widgets added to the canvas · building 1 more…`
- `building = 0, added > 0`: `✦ 3 widgets added to the canvas · show` (button, flashes `newest`)
- any `failed > 0`: append ` · 1 failed`
- all zero: renders nothing (`null`)

Singular forms for 1 ("1 widget added"). The indicator is not an event, has no `data-seq`, and is
excluded from flag/quarantine handling.

## Props removed from `ChatStream` and `RoomPanel`

`onApprove`, `onExecute`, `approvePendingId`. `RenderContext` loses `onApprove`, `onExecute`,
`approvePendingId`, `remediationStatus`; keeps `onFlashWidget`, `appliedExternally`, `onMarkApplied`
(now consumed by the canvas footer, threaded through the same host prop).
