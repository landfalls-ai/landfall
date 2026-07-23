# Quickstart: Comms Collaboration (009)

## Unit (the gate)
`pnpm nx run comms:test` — status-update formatter; send-gate (no-send-without-approval, human-only,
at-most-once, version binding, no-adapter); simulation adapter labels simulated.

## In the app
`pnpm nx serve core-api && pnpm nx serve web` → war room → **Comms** panel: see the drafted stakeholder
update; draft a milestone message; **Approve & send** runs the simulation adapter (labeled simulated) —
nothing really leaves. Send without approval is rejected.

## Real Slack/Teams (out of scope)
Real adapters implement the same `CommsAdapter` port but require human-configured credentials — a later,
creds-gated step; the autopilot never wires real egress credentials.
