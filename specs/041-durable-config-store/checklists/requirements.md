# Specification Quality Checklist: Durable, Secret-Manager-Backed Integration ConfigStore

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-07-29
**Feature**: [spec.md](../spec.md) — GitHub issue #120

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded (durable store + one secrets backend; no REST change, no port
      redesign, no Vault adapter, no caching, no 033 keypair storage)
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification
- [x] Every success criterion (SC-001…SC-008) maps to at least one task (tasks.md coverage table)
- [x] The issue's own acceptance checklist is fully covered: durable `ConfigStore` on the existing
      port (FR-004), non-secrets in Postgres + RLS (FR-001/FR-003), secret values via the external
      secret-manager path (FR-007/FR-011), restart survival proven by integration test (SC-001/SC-002),
      secret values never returned by any read path (FR-009/SC-003)

## Notes

- **One deliberate reading of intent over literal wording**, recorded in spec Clarifications and
  research.md §1: the issue says "the External Secrets / Vault path". ESO is a Kubernetes *sync*
  controller with no runtime write API, so it cannot serve a tenant admin typing an API key into the
  wizard. The feature therefore writes per-tenant secrets directly to the secret manager ESO is already
  pointed at (AWS Secrets Manager per `deploy/external-secrets/cluster-secret-store.yaml`), behind a
  `SecretsBackend` port that makes a Vault KV v2 adapter a configuration swap. The guardrails the issue
  actually states — never a plaintext DB column, never returned to a caller, tenant-scoped with RLS,
  same port — are all met.
- **Not escalated to `state.json.blockedOn`.** Per the runbook, escalation is for a genuine high-impact
  design fork with no reasonable default. Here there is a clear default: use the secret manager the
  repository's own deploy configuration already targets, which is additionally the only option testable
  offline (LocalStack) without the autopilot ever touching real cloud credentials.
- Two behavior changes fall out of the design and are documented rather than hidden: an unknown org
  slug now 404s instead of minting a pseudo-tenant id (FR-014), and feature 028's real-egress opt-in now
  survives a restart (spec Edge Cases, plan Constitution Check §V, quickstart).
