# Next spec (seed for /speckit-specify) — 011 multi-source-triggers (LAST backlog feature)

Broaden how incidents START and how similar past incidents are surfaced. §9 Phase-1 breadth. This is the
final feature in the autopilot backlog (after it, completed.length reaches maxFeatures=11 and the loop
STOPS + CronDeletes itself).

Must include:
- **Multi-source trigger ingestion**: accept incident triggers from Datadog, Coralogix, and Grafana
  (in addition to the existing feature-002 sources) — each via a read-only, credential-proxied adapter
  that maps the provider's alert payload → the canonical trigger event that opens an incident.
- **On-call paging + join links (draft/approval-gated for anything outbound)**: when an incident opens,
  produce a paging draft + a war-room join link; actually paging an on-call rotation (PagerDuty/Opsgenie)
  is an OUTBOUND action → reuse feature-009's approval-gated + dry-run/simulation adapter pattern (no
  real page sent autonomously; real provider creds are a human-gated step).
- **Similar-incident retrieval**: given a new incident, surface the most similar past incidents
  (by entity/signal/root-cause) as read-only context to accelerate diagnosis — a projection/similarity
  over the incident history (pgvector is available per the stack; a deterministic keyword/entity match is
  an acceptable first cut for the gate).

Guardrails: trigger/adapter reads are read-only + credential-proxied + tenant-scoped; anything outbound
(paging) is approval-gated + dry-run by default (no real page, no real provider creds wired
autonomously); untrusted alert content is data. Constitution I/II/IV/V/VI/VII.

Pattern: a pure-TS lib (trigger normalization + similarity, jest-testable = the gate) + a core-api module
+ minimal web. Reuse feature-002's plugin/proxy shape for the inbound adapters and feature-009's
approval-gated egress for paging.

After 011 merges, the autopilot has completed the whole war-room backlog (005–011) → it STOPS.
Recommended parallel follow-up (not a backlog feature): the standing booted-Nest integration test
(005–011) and the `warroom` CLI / stdio-MCP transport for the edge bridge (006 follow-up).
