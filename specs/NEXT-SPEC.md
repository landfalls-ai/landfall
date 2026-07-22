# Next spec (seed for /speckit-specify) — 007 remediation-execution

**The shared, approval-gated remediation EXECUTION path** — the counterpart to 006's `propose_action`.
Remediation is executable from **BOTH** the central war room **AND** a participant's own edge agent, but
**always human-initiated + approval-gated** (Constitution V — attended, never autonomous). Both paths
funnel through **one** gated executor so neither is a bypass.

Must include:
- **Propose → dry-run preview → explicit human approval → execute** via **credentialed WRITE adapters**
  (feature-002 proxy, write tools SEGREGATED from read; the write capability is never under model
  control). An `edge.action.proposed` (006) or a war-room-authored proposal becomes an
  `remediation.approved` then `remediation.executed` / `remediation.failed` — each event-sourced with
  actor (who approved, who executed) + provenance (IV).
- **Dual initiation, one gate**: a war-room member and an edge agent both create proposals; the SAME
  approval + execution path applies. The actor model (006: humanActorId + agentInstanceId) records who
  proposed, who approved, and which path executed.
- **Guardrails (hard, never weakened)**: an explicit human approval event MUST precede any write; the
  executor defaults to dry-run; every write adapter is read/write-separated + credential-proxied +
  tenant/incident-scoped; untrusted content cannot reach the write path; full audit + rollback-awareness.
- **Consolidation + postmortem hooks**: executions land on the shared timeline and in the acting
  member's sub-tab (006), ready for the 008 scribe to narrate.

EXCLUDES: scribe/postmortem (008), comms mirror (009), EKS deploy (010), triggers breadth (011).

Guardrail note for the autopilot: this is the **highest-blast-radius** feature. If any step would
require weakening the approval gate, the credential proxy, tenant isolation, or the sandbox — STOP and
set `state.blockedOn`. Real write adapters against real infra are an external-creds/irreversible-infra
concern: implement against the LocalStack/simulation harness + a dry-run-only default; do NOT wire real
production credentials autonomously.
