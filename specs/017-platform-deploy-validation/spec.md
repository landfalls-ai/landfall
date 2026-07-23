# Feature Specification: Platform Deploy Validation

**Branch**: `017-platform-deploy-validation` | **Created**: 2026-07-23 | **Status**: In progress
**Input**: Validate the feature-010 Helm chart on a LOCAL cluster and add a prod-safety guard for the
remediation write adapter. Local context ONLY (rancher/docker-desktop) — never the real AWS EKS contexts.

## User Scenarios
### US1 — Remediation fails closed on a prod endpoint (P1) — DONE
The AWS remediation adapter REFUSES a non-local endpoint unless `REMEDIATION_ALLOW_PROD=true`, so a
misconfigured prod endpoint (or the autopilot) can never silently write to production.
**Acceptance**: `endpointGuard` — local allowed; non-local refused unless opt-in; unit-tested.
### US2 — Chart validates on a local cluster (P2)
`helm lint` + `helm template` (offline) + a documented `helm install --dry-run` against a LOCAL context;
never the AWS EKS contexts. Detect + refuse a non-local context.

## Requirements
- FR-001 (done): `REMEDIATION_ALLOW_PROD` guard on the AWS write adapter (fail closed off-local).
- FR-002: `helm lint` + `helm template` render clean (already gated); document local `helm install
  --dry-run` steps (rancher/docker-desktop only).
- FR-003: NEVER deploy to / dry-run against a real AWS EKS context; NEVER wire real creds. Local only.

## Success Criteria
- SC-001: non-local remediation endpoint refused unless REMEDIATION_ALLOW_PROD=true (unit-tested).
- SC-002: chart lints + templates clean; local-validation steps documented.
- SC-003: 0 interaction with real clusters/registries/creds.

## Assumptions
- The machine's kubeconfig contains REAL esh-* EKS contexts — those are off-limits. Only
  rancher-desktop/docker-desktop are used, and only for `--dry-run`. The autopilot does not run cluster
  commands; a human performs the actual local install using the documented steps.
