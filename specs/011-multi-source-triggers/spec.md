# Feature Specification: Multi-Source Triggers

**Feature Branch**: `011-multi-source-triggers` | **Created**: 2026-07-23 | **Status**: Draft
**Input**: Broaden how incidents start (Datadog/Coralogix/Grafana alerts → canonical trigger),
approval-gated on-call paging + join links, and surface similar past incidents. The LAST backlog feature.

## Clarifications
### Session 2026-07-23
- Q: Real paging (PagerDuty/Opsgenie) now? → A: **No.** Paging is OUTBOUND → reuse the 009 approval-gated
  + dry-run/simulation pattern; no real page sent and no provider creds wired autonomously.
- Q: Trigger adapter reads? → A: Read-only, credential-proxied, tenant-scoped normalization of each
  provider's alert payload → ONE canonical trigger; untrusted alert content is data.
- Q: Similarity approach? → A: A deterministic entity/signal/keyword match over past incidents for the
  gate (pgvector is available for a later semantic upgrade).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Any source can open an incident via one canonical trigger (Priority: P1)
An alert from Datadog, Coralogix, or Grafana is normalized into the same canonical trigger shape, so the
incident flow is identical regardless of source.
**Why**: Broadening intake without forking the incident pipeline is the core value + the MVP.
**Independent Test**: Feed a sample payload from each provider; assert each normalizes to a canonical
trigger with source, entity, severity, title, and signal populated.
**Acceptance Scenarios**:
1. **Given** a Datadog/Coralogix/Grafana alert payload, **When** normalized, **Then** a canonical trigger
   with {source, entity, severity, title, signal} is produced.
2. **Given** an unknown source, **When** normalized, **Then** it is rejected (no fabricated trigger).

### User Story 2 - Similar past incidents surface as context (Priority: P2)
For a new incident, the most similar past incidents are surfaced (by entity/signal/keywords) as
read-only context to speed diagnosis.
**Independent Test**: Given a target trigger + a set of past incident summaries, assert the ranked
similar list puts entity/signal matches first and excludes unrelated ones.
**Acceptance Scenarios**:
1. **Given** past incidents, **When** similar-incident retrieval runs for a new one, **Then** it returns
   them ranked by similarity (same entity/signal first), read-only.

### User Story 3 - Approval-gated paging + join link (Priority: P3)
On open, a paging draft + a war-room join link are produced; actually paging is outbound → it requires
human approval and is simulated (no real page).
**Independent Test**: Build a page draft for a trigger; assert it contains the entity, severity, and a
join link, and that sending reuses the approval-gated dry-run egress (no real page).
**Acceptance Scenarios**:
1. **Given** a new incident, **When** a page draft is produced, **Then** it includes entity + severity +
   join link and is not sent without human approval (simulated send only).

### Edge Cases
- Malformed provider payload → rejected with a reason; no partial/fabricated trigger.
- Untrusted alert text → data only; cannot change routing or auto-page.
- No past incidents → similar retrieval returns empty (no fabrication).

## Requirements *(mandatory)*
- **FR-001**: The system MUST normalize Datadog, Coralogix, and Grafana alert payloads into ONE canonical
  trigger {source, entity, severity, title, signal, receivedAt, raw}; unknown sources are rejected.
- **FR-002**: Trigger adapters MUST be read-only, credential-proxied, and tenant-scoped; untrusted alert
  content MUST NOT change routing or trigger any action.
- **FR-003**: The system MUST surface similar past incidents (ranked by entity/signal/keywords) as
  read-only context; empty when none.
- **FR-004**: On open, the system MUST produce a paging draft (entity + severity + join link); actually
  paging MUST be approval-gated + dry-run/simulation (reuse feature 009); no real page, no provider creds
  wired autonomously.
- **FR-005**: Every trigger/similarity/paging step MUST be event-sourced or projected (reconstructable),
  tenant-scoped, and audited.

### Key Entities
- **Canonical Trigger**: normalized alert (source, entity, severity, title, signal, receivedAt, raw).
- **Similar Incident**: a past incident summary + a similarity score/reasons.
- **Page Draft**: entity + severity + join link; sent only via the approval-gated dry-run egress.

## Success Criteria *(mandatory)*
- **SC-001**: 100% of the three providers' sample payloads normalize to a complete canonical trigger; an
  unknown source is rejected 100% of the time.
- **SC-002**: Similar-incident retrieval ranks same-entity/same-signal matches above unrelated ones;
  returns empty (not fabricated) when there is no history.
- **SC-003**: A page draft always includes entity + severity + a join link; 0 real pages sent (simulation
  only); no untrusted content can auto-page or reroute.

## Assumptions
- Feature 002's trigger gateway + canonical incident-open flow exist; this feature adds provider adapters
  + similarity + paging drafts on top and maps into the existing canonical trigger.
- Paging egress reuses feature 009's approval-gated dry-run adapter; real PagerDuty/Opsgenie adapters are
  human-creds-gated (out of scope).
- Deterministic similarity is the first cut; pgvector-based semantic similarity is a later enhancement.
- After this feature merges, the autopilot backlog (005–011) is complete and the loop stops.
