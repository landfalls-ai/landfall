# Quickstart: Page Acknowledgement

How to build, test, and verify feature 055. Read
[`contracts/page-acknowledgement.md`](./contracts/page-acknowledgement.md) first.

## 1. Run the unit suites

```bash
pnpm nx run oncall:test -- events join-state ack
```

Covers: `acknowledgedEvent()`/`isOnCallEvent()` builder+guard, `joinStates()`'s new
`'acknowledged'` fold (including the precedence-over-presence rule and round-scoping), and any
pure ack-decision helper in `libs/oncall/src/ack.ts`.

## 2. Run the integration suite

```bash
pnpm dev:up
pnpm nx run core-api:test:integration -- oncall-acknowledgement
```

Must demonstrate, against a real Postgres:

1. A valid Slack-link redemption appends exactly one `oncall.page.acknowledged` event.
2. Redeeming the same link twice appends only one event (FR-004).
3. A ticket for a different responder/round is rejected with zero event appended (FR-006).
4. The room ack endpoint produces the same event shape and idempotency for an authenticated,
   actually-paged responder; a non-paged authenticated user is rejected.
5. Acking via Slack then the room (or vice versa) for the same round still yields exactly one
   event — no error surfaced on the second call (FR-009/FR-010).
6. After a new paging round is resolved, a responder's acknowledgement from the *previous* round
   no longer shows as `'acknowledged'` in `joinStates()` output (SC-004).

## 3. Manually verify the Slack DM link

Against a local `dev:up` environment with feature 028's paging draft flow exercised (or its
existing test fixtures): confirm the generated Slack DM body includes the ack link alongside the
existing dashboard link and onboarding snippet, and that clicking it (or curling it directly)
acknowledges without requiring a Landfall session.

## 4. What "done" looks like

- [ ] Unit suite green (event builder, join-state fold, ack decision logic).
- [ ] Integration suite green, covering all six scenarios in §2.
- [ ] Every existing consumer of `JoinStatus`/`joinStates()` (enumerated per
      `contracts/page-acknowledgement.md`'s Join-state contract) explicitly handles the new
      `'acknowledged'` value — no silent fallthrough.
- [ ] Feature 028's existing paging tests (`libs/oncall` and any `apps/core-api` oncall
      integration spec) pass unmodified.
