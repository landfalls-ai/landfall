# Research: Multi-Source Triggers (011)
## D1 — One canonical trigger, per-provider normalizers
**Decision**: `normalizeTrigger(source, payload)` dispatches to Datadog/Coralogix/Grafana mappers → a
single CanonicalTrigger; unknown source throws. **Rationale**: the incident pipeline stays source-
agnostic (feature-002). **Rejected**: provider-specific incident flows (forks the pipeline).
## D2 — Deterministic similarity first
**Decision**: `findSimilarIncidents(target, candidates)` scores by same-entity + same-signal + keyword
overlap, ranked desc. **Rationale**: testable gate now; pgvector semantic upgrade later. **Rejected**:
LLM/embedding similarity in the gate (non-deterministic, needs a model).
## D3 — Paging reuses feature-009 egress
**Decision**: A page draft is produced by the lib; sending goes through feature-009's approval-gated
dry-run comms egress (a page = an outbound message). **Rationale**: one egress gate, no duplication; no
real page. **Rejected**: a new paging gate/adapter (duplicates 009; risks a second bypass).
