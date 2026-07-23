# Research: Scribe Consolidation (008)

## D1 — Draft = pure projection, not stored document
**Decision**: `buildPostmortem(events)` folds the timeline into a structured draft each time it is
requested. **Rationale**: reconstructable (IV), always current, jest-testable with no containers.
**Rejected**: a mutable postmortem document (drifts from the timeline; needs sync).

## D2 — Structured content, not free-form LLM prose
**Decision**: The scribe assembles STRUCTURED sections (summary line + lists) deterministically from
events. **Rationale**: deterministic + testable + no LLM dependency in the gate; an LLM polish pass can
layer on later. **Rejected**: generating prose via the model now (non-deterministic, untestable gate).

## D3 — Reuse the event vocabularies of 004/005/006/007
**Decision**: Read `agent.finding` / `agent.hypothesis.raised` (root cause) / `agent.widget.*` (widgets)
/ `edge.*` (participants + trails) / `remediation.*` (ledger). **Rationale**: single source of truth;
no new events except the saved-draft snapshot. **Rejected**: a parallel scribe-only event stream.

## D4 — Saved draft is an event, read-only, no publish
**Decision**: Saving appends `scribe.postmortem.drafted` {author, at, summary}; nothing leaves the
system. **Rationale**: auditable + Constitution V; external publish is 009. **Rejected**: writing to a
status page here (that is 009's scope + needs approval/comms guardrails).
