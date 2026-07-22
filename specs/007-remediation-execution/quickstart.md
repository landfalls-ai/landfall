# Quickstart: Remediation Execution (007)

## Unit (the gate — no containers)
State machine + guard + simulation adapter (no-execute-without-approval, human-only approval,
at-most-once, version binding, no-adapter):
```
pnpm nx run remediation:test
```

## In the app
```
pnpm nx serve core-api && pnpm nx serve web
```
- Propose a remediation (war room, or promote an edge `edge.action.proposed`).
- Try to execute without approval → rejected (nothing runs).
- A human clicks **Approve** → then execute → the **simulation** adapter runs and records a result
  labeled `simulated: true`. Timeline shows proposed → approved → executed, attributed to
  proposer/approver/executor; it also appears in the member's sub-tab (006).
- Verify: agent cannot approve; a second execute is rejected; a changed proposal invalidates the prior
  approval; no real write occurs.

## Real write adapters (out of scope here)
Real AWS/k8s/etc. adapters plug into the same `WriteAdapter` port but require explicit, human-configured
credentials and are a later creds-gated increment — the autopilot will NOT wire real production
credentials unattended (default stays dry-run/simulation).
