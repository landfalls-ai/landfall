# Research: Remediation Execution (007)

## D1 — The gate is a pure state machine over the timeline
**Decision**: Model each remediation as a fold over its events (`proposed` → `approved` → `executing` →
`executed`|`failed`) in `libs/remediation`; `canExecute(state, approverIsHuman)` returns allowed only if
there is a human approval bound to the current proposal version AND it has not already executed.
**Rationale**: the gate is the safety property; making it a pure function makes it exhaustively testable
(the merge gate) and reconstructable (IV). **Rejected**: enforcing the gate only in the controller
(untestable without a booted stack; easy to bypass from a second entry point).

## D2 — Approval binds to a proposal version (content hash)
**Decision**: A proposal carries a `version` = stable hash of its (action, params, description). An
approval records that version; execution checks the approval's version equals the current proposal's.
**Rationale**: prevents "approve a safe preview, then execute a changed action" (FR-006). **Rejected**:
approving by proposal id only (allows content swap after approval).

## D3 — Human-only approval
**Decision**: The approve endpoint records the approver from the verified human session (actorType
`human`); the guard rejects any approval whose actorType is not human. An agent (central or edge) can
only `propose`. **Rationale**: Constitution V. **Rejected**: letting a trusted agent auto-approve
(defeats the whole gate).

## D4 — Write-adapter port; dry-run/simulation only
**Decision**: A `WriteAdapter` interface `{ id, supports(actionType), execute(action, ctx): Promise<Result> }`
segregated from read plugins; the ONLY registered adapter is `SimulationWriteAdapter` (deterministic,
labels results `simulated:true`, no real side effect, over the 002 LocalStack harness). Real adapters
are a later creds-gated increment behind the same port. **Rationale**: II + V + the autopilot guardrail
(no autonomous prod writes). **Rejected**: wiring a real AWS/k8s write client now (irreversible-infra /
external-creds — the loop must not do this unattended).

## D5 — At-most-once execution
**Decision**: Once a remediation reaches `executing`/`executed`, further execute attempts are rejected
by the guard (idempotency). **Rationale**: FR-005; avoids double-apply. **Rejected**: relying on the
client not to double-submit.

## D6 — Dual path, one executor
**Decision**: A proposal may be created by the war room (`remediation.proposed`) or promoted from an
edge proposal (feature 006 `edge.action.proposed`); both become the same `remediation.*` lifecycle and
the same executor. **Rationale**: FR-003 (no bypass). **Rejected**: a separate edge execution path.
