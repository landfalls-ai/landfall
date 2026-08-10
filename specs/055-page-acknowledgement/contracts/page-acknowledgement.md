# Contract: Page Acknowledgement

## Slack-link redemption endpoint

`GET /o/:slug/oncall/ack/:ticket` (exact path confirmed at task time against the existing
`apps/core-api/src/oncall/` module's routing convention)

- **Input**: a signed ack ticket (research.md R1) in the path, minted at page-send time.
- **Verification order** (mirrors the cost-ascending posture established elsewhere — feature
  040's guard, #054's ingest hardening): (1) signature + audience + expiry check — no I/O; (2)
  incident/tenant existence check; (3) idempotency check (does an `oncall.page.acknowledged`
  already exist for this `(responderId, resolutionSeq)`?) — if yes, treat as success (FR-004),
  do not append again; (4) append the event.
- **Success response**: a simple confirmation (redirect to the incident room, or a minimal
  confirmation page) — never an error for an already-acknowledged round (FR-010).
- **Failure modes**: invalid/expired/wrong-audience ticket, or a ticket whose `responderId`
  cannot be matched to the paged responder → rejected, **no event appended**, actor never
  misattributed (FR-006). Exact error presentation (redirect vs. JSON) is a task-level detail;
  the invariant is no event on failure.

## Room ack action endpoint

`POST /o/:slug/incidents/:incidentId/oncall/ack` (exact path confirmed at task time), guarded
by the same session-authentication chain as other in-room actions (research.md R5).

- **Input**: none beyond the authenticated session + path incident id — the responder is
  derived from the session, not a client-supplied field (prevents acking on someone else's
  behalf).
- **Verification order**: (1) session auth (existing guard); (2) is this authenticated identity
  actually the currently-paged responder for the current round? If not, reject (FR-006); (3)
  idempotency check identical to the Slack path; (4) append the event.
- **Success/failure**: identical semantics to the Slack path — success (including
  already-acknowledged) is never an error; a non-paged identity attempting to ack is rejected.

## Shared invariant (FR-009/FR-010)

Both endpoints funnel into the **same** underlying "append `oncall.page.acknowledged` if not
already present for this round" operation. A test asserting Slack-then-room and room-then-Slack
both produce exactly one event is required (this is the two-path race/duplicate case from the
spec's Edge Cases).

## Join-state contract (FR-007/FR-008)

`GET` endpoints (or realtime payloads) that already expose `JoinState[]` for the room MUST, after
this story, be able to report `'acknowledged'` as a value in the `join` field — any consumer
(web UI, manager-brief projection, MCP tools) that pattern-matches on `JoinStatus` MUST be
updated to handle the new value explicitly rather than falling through a default case that would
silently mis-render it. Enumerate and check every existing consumer of `JoinStatus`/`joinStates()`
at task time.
