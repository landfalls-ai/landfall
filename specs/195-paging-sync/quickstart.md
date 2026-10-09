# Quickstart: Bi-Directional Paging-Tool Sync (195)

**Revised 2026-09-11.** The original quickstart's "any stored test token resolves `simulated:
true`" description no longer holds — see M5/S7 in spec.md: `PagerDutyCommsAdapter`/
`OpsgenieCommsAdapter` are now always registered and reject explicitly when writes are disabled,
rather than falling through to `SimulationCommsAdapter`.

## Unit (the gate + adapters) — no real PD/OG call in any test

`pnpm nx run comms:test` — extended with:

- a `pd-action`/`og-action` draft is rejected explicitly (`ForbiddenException`) when writes are
  disabled for that provider, before any event is appended.
- an agent session (no `req.user`) cannot approve or send one.
- `approve()` with `{viaStandingApproval: true}` against a `pagerduty:`/`opsgenie:` channel is
  refused regardless of who granted the underlying standing approval (M4 regression test).
- `send` against a writes-disabled tenant returns an explicit `failed` outcome, never
  `simulated: true` (S7).
- an org with PagerDuty configured and **no** chat provider configured gets a real (injected-fake-
  client, non-simulated) write once PD writes are enabled (M5/SC-006 regression test) — this is the
  test that would have caught the original `isRealEgress` disjunction bug.
- the room-link note is sent at most once across repeated link events (S5's raw-event join).
- `pagerduty:resolve:<id>` sent, then a synthetic `incident.resolved` webhook whose `agent.id`
  matches the stored `writeAsUserId`, produces zero additional timeline events (M7 regression test).
- an Opsgenie acknowledge/close webhook whose `username` is `landfall-writeback` is recognized and
  skipped, and a real human's genuine acknowledge (a different `username`, or none) is not (M6
  regression test).

`pnpm nx run integrations:test` — extended with: the write-enable toggle (admin-only, audit entry
recorded, `writeAsEmail` required + resolved to a real `writeAsUserId` via a fake `GET /users`
response for PagerDuty, the single-connection refusal for S1), and the new `PdClientLike`
`.put`/`.post` write methods (injected fake client only).

## In the app (no real PD/OG credentials needed)

`pnpm nx serve core-api && pnpm nx serve web` → an org with a PD-linked incident → Integrations
panel → enable "PagerDuty writes" (dev/local: the flag can be set with any stored test token; the
adapter is registered and will attempt a call against whatever fake/test client is wired in for
that environment — there is no "simulated" fallback for a paging channel once writes are enabled,
per M5/S7) → war room → the new Paging Actions panel shows "Acknowledge in PagerDuty" / "Resolve in
PagerDuty" — click one, approve the draft in the Comms panel (a real per-message click; there is no
standing-approval path available for this channel, M4), **Approve & send** runs the adapter; the
timeline shows drafted → approved → sent with the approver's identity. Send without approval is
rejected, identical to every existing comms kind. "Create a new PD incident" has no affordance in
v1 (deferred, M2/M3).

## Real PagerDuty/Opsgenie (out of scope for local verification)

Real writes require: a PD REST API key with **Read & Write** access level (or an OG integration key
with **Update Access**), the tenant's `pagerduty-write`/`opsgenie-write` flag turned on (single
connection only, S1), and a `writeAsEmail` that resolves to a real PD user via `GET /users` at
enable time. This is human-configured and credential-gated exactly like real Slack egress — CI
never exercises a real PD/OG write. The exact `@pagerduty/pdjs` `.put`/`.post` wire shape used by
the write methods is **not validated against a live PD sandbox call** — a recorded, open gap
(spec.md Assumptions) for whoever first turns this on against a real PagerDuty account.

## Loop-safety smoke checks (SC-003)

**PagerDuty**: with a PD-linked incident and writes enabled, send a "Resolve in PagerDuty"
`pd-action`, then replay a synthetic PD `incident.resolved` webhook whose `event.agent.id` equals
the stored `writeAsUserId` — assert no second timeline event is appended, and no second incident
is opened (M2's actual failure mode, not just a duplicate timeline entry — the create flow that
could have caused a second incident no longer exists in v1, so this assertion is now
structurally guaranteed rather than merely tested).

**Opsgenie**: with an OG-linked incident and writes enabled, send an "Acknowledge in Opsgenie"
`og-action`, then replay a synthetic OG `Acknowledge` webhook whose `username` is
`landfall-writeback` — assert no second timeline event is appended; replay a second one with a
genuinely different (or absent) `username` and assert it **is** recorded (the negative case,
proving the check discriminates rather than suppressing everything).
