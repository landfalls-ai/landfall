# Contracts — Feature 004: Diagnosis Agent

| File | Contract |
|---|---|
| `agent-tools.md` | The agent's capability-scoped tool set (Zod-typed). The tools ARE the agent's only powers and the injection boundary. |
| `timeline-events.md` | The agent's timeline/realtime event types (narration, findings, hypothesis, proposal). |
| `eval.md` | The CloudFront-5xx agent eval — cassette record/replay, outcome assertions, trust score. |

**Security invariants every contract upholds** (SC-005/006/008):
- Tenant + incident + plugin **scope come from the trusted `RunContext`**, never from model output.
- Data tools are **read-only** (feature-002 proxy); there is **no external-write tool**.
- Tool output (telemetry/logs) is treated as **untrusted data**, never instructions.
- Every finding/hypothesis carries **provenance**; every step is a timeline event + audited.
- The remediation proposal is **approval-gated** and never executed (Phase 2).
