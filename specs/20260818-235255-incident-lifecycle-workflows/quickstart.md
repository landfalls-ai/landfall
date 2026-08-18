# Quickstart: verifying this feature

## Configuration (User Story 1, 5)

1. Sign in as an org admin with AWS and Datadog connected; open Settings → Workflows.
2. Enable a Converge-stage Datadog query step, scoped to trigger source PagerDuty; save.
3. Reload — confirm the same selection loads back.
4. Disconnect Datadog; reopen the screen — confirm the step shows as needing attention, not gone.

## Query step execution (User Story 2)

1. Trigger (or hand-declare + manually append) an incident with `alertSource: 'pagerduty'`.
2. Advance it to Converge (`POST .../events {type: 'stage.changed', payload: {stage: 'converging'}}`
   via the war-room UI's stage control).
3. Confirm a timeline finding appears, attributed to the workflow/Converge/the Datadog step, within
   a few seconds (fire-and-forget, not part of the append's own response).
4. Repeat with an incident whose `alertSource` is NOT pagerduty — confirm the scoped step does
   not fire.
5. Temporarily break the Datadog credential (or use an unconnected integration in the config) —
   confirm a failure finding is posted and the incident still advances/other steps still run.

## Action step (User Story 3)

1. Configure a Mitigate-stage action step against a ticketing-capable integration (none exist yet
   in this codebase per FR-013 — exercised instead with a stubbed/test ticketing capability, or
   deferred to integration testing once Jira/Monday land; unit/contract tests cover the proposal
   creation directly against `RemediationService.propose`).
2. Advance an incident to Mitigate — confirm a `remediation.proposed` event appears with
   `origin: 'workflow'`, and nothing is written externally.
3. Approve it as a human — confirm it proceeds through the existing approval→execute path
   unchanged.

## Landfall stage (User Story 4)

1. Resolve/close an incident with the postmortem-prompt step enabled.
2. Confirm the postmortem draft is surfaced/linked (it was always computable — this only checks
   the UI prompts for it at the right moment).
3. Confirm org-memory extraction still runs exactly as it did before this feature (no regression,
   no duplication) — this feature adds no code on that path to break.

## Known gap

No live end-to-end run against a real deployed org (needs a running dev server + a real connected
integration) — same class of gap the last several features in this repo have recorded rather than
glossed over.
