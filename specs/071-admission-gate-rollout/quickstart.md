# Quickstart: Enable the Admission Gate Safely

This walks through verifying this feature's deliverables once implemented.
It is also the literal walkthrough SC-001 asks an unfamiliar operator to
follow (once `contracts/admission-gate-runbook.md` is written out in full —
this quickstart is the *engineering* verification; the runbook is the
*operational* one, and they should stay consistent).

## 1. Run the new brief/gate-state integration tests

```bash
pnpm nx run core-api:test:integration -- mcp-connector
```

Expect (once US1's tasks are implemented):
- The existing `off`-state assertions pass unmodified (SC-005 of feature 042
  still holds — this spec must not touch that test).
- A new `shadow`-state block asserts the brief is byte-identical (modulo
  `elapsed`) to the `off`-state brief for the same fixture.
- A new `on`-state block asserts a claim that has crossed its bar appears as
  established, and one that hasn't remains absent/unestablished.

## 2. Verify no production code changed

```bash
git diff --stat dev...HEAD -- apps/core-api/src libs/vetting/src
```

Expect: empty, or only a minimal test-fixture helper addition explicitly
called out in this spec's tasks.md — per FR-008 and SC-004. If this shows a
change to `admission-gate.service.ts`, `claims.ts`, `context-filter.ts`, or
`shadow-report.ts`, that is a scope violation of this spec and should be
reverted or split into its own issue.

## 3. Walk the runbook against a scratch organization

Using `contracts/admission-gate-runbook.md` once written:

1. Confirm `ADMISSION_GATE_ENABLED=true` in the target environment (dev only
   — never do this against a real customer org from this walkthrough).
2. `PATCH /o/<scratch-org-slug>/admission-policy` with `{"mode": "shadow"}`.
   Confirm `GET` reflects it and no agent/room behavior changed.
3. Stage a claim on a scratch incident that would fail the `incident` kind's
   bar. Confirm a `admission.shadow.would-exclude` log line is emitted
   (locally: check the NestJS logger output; in a deployed env: the
   environment's log backend per feature 039).
4. Follow `contracts/friction-measurement-method.md` against that one log
   line. Confirm it produces the expected count/class/missing breakdown.
5. `PATCH` with `{"mode": "on"}`. Confirm the same claim, if it later crosses
   its bar, becomes visible in agent context (e.g. via `get_manager_brief`)
   and was NOT visible before crossing it.
6. `PATCH` with `{"mode": "shadow"}` to roll back. Confirm the already-admitted
   claim from step 5 is still visible (sticky admission) — this is the one
   fact most likely to be gotten wrong, per the runbook contract's own
   warning.

Time this walkthrough — SC-001 requires under 15 minutes for someone
following only the runbook (not this quickstart, which assumes engineering
familiarity).

## Out of scope for this quickstart

- Actually flipping any real customer organization's gate mode — this
  quickstart, like the whole spec, is scoped to a scratch/dev organization.
- Building a dashboard or automated friction alerting.
