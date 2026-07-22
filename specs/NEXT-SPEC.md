# Next spec (seed for /speckit-specify) — 008 scribe-consolidation

Maintain the consolidated incident trail and draft a **postmortem** that narrates the whole incident —
**each participant's** investigation (their edge-agent trail, 006) AND every **remediation action taken**
(proposed → approved → executed/failed, 007) — with timeline + provenance (who proposed, who approved,
who executed). Read-only (the scribe drafts; humans finalize). §4.3–4.4, §9 Phase-1.

Must include:
- A **postmortem projection** over the incident timeline: summary, chronological timeline of key events
  (findings, hypotheses, the ranked root cause from 004, widgets built in 005, remediations from 007),
  and a **per-participant section** (each member + their edge agent's contributions, from 006's actor
  model + `filterTrail`).
- **Remediation ledger**: every `remediation.*` outcome with actor attribution + simulated/real label.
- **Draft, not final**: the scribe produces a draft document (event-sourced as a `scribe.postmortem.drafted`
  entry); a human edits/finalizes. Propose-only, no external publish (comms is 009).
- Pure-TS projection lib (jest-testable) mirroring 006/007, + a core-api endpoint to fetch/regenerate the
  draft; optional web "Postmortem" tab.

Guardrails: read-only; event-sourced + reconstructable; tenant/incident-scoped; untrusted content is
data. Constitution IV/V/VI/VII. EXCLUDES: comms mirror / external status page (009), EKS deploy (010).

Note: also a good moment to close the **standing integration-test gap** (005/006/007) with one
booted-Nest test, since the scribe reads across all of their events.
