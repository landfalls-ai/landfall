# Agent timeline & realtime events

The agent's activity is event-sourced on the incident timeline (feature 001) with
`actorType: agent`, `actorId: diagnosis-agent`, and provenance. Each append fans out over the
realtime bus (feature 001), so narration + widgets are live for all viewers (same path feature-003
dashboards use). Web renders these as chat messages / the hypothesis card / the approval-gated
proposal.

| Event type | When | Payload highlights |
|---|---|---|
| `agent.run.started` | run begins | `runId`, `entity`, `plan` |
| `agent.query` | a read tool is called | `source`, `operation`, `resource` (the visible tool call) |
| `agent.finding` | a finding is posted | `text`, `interpretation`, `provenance[]`, `widgetId?` |
| `agent.widget.requested` | `add_widget` succeeds | `widgetId`, `widgetType`, `rationale` (→ dashboard.version.created follows, feature 003) |
| `agent.hypothesis.raised` | conclusion | `statement`, `confidence`, `evidence[]`, `alternatives[]` |
| `agent.remediation.proposed` | proposal | `proposalId`, `description`, `dryRunPreview`, `status: proposed` |
| `agent.run.concluded` / `agent.run.gaveup` | end | `reason`, `usage {toolCalls, wallMs, tokens}` |

Realtime channel: the existing `incident.{id}` room (feature 001) — clients already subscribed to the
incident receive these as `incident.event`, so no new transport. The web dashboard subscription
(feature 003 `useDashboardStream`) is extended to render agent messages + the hypothesis/proposal
cards + a trust-score badge.

Every `agent.remediation.proposed` and each `agent.query` is also an **audit** entry (feature 001).
