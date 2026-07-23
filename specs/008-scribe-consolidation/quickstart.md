# Quickstart: Scribe Consolidation (008)

## Unit (the gate)
`pnpm nx run scribe:test` — buildPostmortem over a populated timeline: root cause, widgets, per-participant
sections (no leakage), remediation ledger (failed shown as failed), no fabrication when empty.

## In the app
`pnpm nx serve core-api && pnpm nx serve web` → open the war room → **Postmortem** panel shows the draft
assembled from the incident; **Save draft** records a `scribe.postmortem.drafted` snapshot.
