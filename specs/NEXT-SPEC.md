# Next spec (seed for /speckit-specify) — 009 comms-collaboration

Keep the humans in sync: draft **status-page / stakeholder updates** and **mirror** key war-room activity
to Slack/Teams — approval-gated, propose-only for anything that leaves the system (Constitution V).
Builds on 008's postmortem draft + the consolidated timeline. §4.3, §9 Phase-1/2.

Must include:
- **Stakeholder update drafts**: generate a concise external-facing status update from the incident state
  (severity, impact, current status, next update time) — a DRAFT a human approves before it is sent.
- **Outbound mirror (approval-gated)**: post incident milestones (opened, root-cause hypothesis, remediation
  executed, resolved) to a configured Slack/Teams channel — every outbound message requires explicit human
  approval (reuse the 007 approval-gate pattern); nothing auto-publishes.
- **Inbound context (optional)**: surface replies from the mirrored channel back onto the timeline as
  read-only context (attributed), so the room sees stakeholder questions.
- Pure-TS draft/formatter lib (jest-testable) + a core-api CommsModule (draft + approval-gated send) +
  a web Comms panel. The actual Slack/Teams transport is behind an adapter port with a **dry-run/
  simulation adapter** as the default — real channel credentials are a human-gated step (NEVER wired
  autonomously, same guardrail as 007's write adapters).

Guardrails: propose/draft-only until human approval; outbound is the ONLY place data leaves the system,
so it is approval-gated + audited + tenant/incident-scoped; untrusted content is data. Constitution
II/IV/V/VI/VII.

EXCLUDES: EKS deploy (010), triggers breadth (011). Note: strong moment to also add the standing
booted-Nest integration test across 005–009.
