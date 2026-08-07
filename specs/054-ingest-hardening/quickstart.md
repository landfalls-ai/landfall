# Quickstart: Paging-Tool Ingest Hardening

How to build, test, and verify feature 054. Read
[`contracts/ingest-hardening.md`](./contracts/ingest-hardening.md) first — it defines the exact
response-shape and ordering guarantees this feature proves.

**Prerequisite**: stories #206 (PagerDuty inbound) and #207 (Opsgenie inbound,
`specs/052-opsgenie-webhook-ingest/`) must be implemented — this feature tests and documents
their endpoints, it does not build them. If either is not yet merged, the dependent tasks in
`tasks.md` are blocked, not skipped.

## 1. Run the new integration suites

```bash
pnpm dev:up   # Postgres/Redis via Testcontainers-adjacent local infra, per README.md
pnpm nx run core-api:test:integration -- trigger-pagerduty-hardening
pnpm nx run core-api:test:integration -- trigger-opsgenie-hardening
```

Each suite must demonstrate, against a real Postgres via Testcontainers:

1. A valid, correctly-signed payload opens (first delivery) or attaches (repeat delivery for the
   same alert) an incident.
2. An invalid-signature / wrong-secret payload is rejected with the endpoint's uniform 401 body —
   run this with three different underlying causes (wrong secret, tampered signature, missing
   signature header) and diff the three response bodies: they must be byte-identical.
3. A redelivered (identical) valid payload does not create a second incident or a second timeline
   event for the same provider-side event — assert exactly one of each.
4. A payload matching neither PagerDuty's nor Opsgenie's nor CloudWatch's nor Datadog's shape
   422s with no partial incident.

## 2. Run the check-ordering (no-DB-on-early-reject) assertion

```bash
pnpm nx run core-api:test -- pagerduty.guard opsgenie-webhook.guard
```

This is a unit-level test (see `research.md` R5) with a mocked repository/Prisma client injected
into the guard. Assert:

- A structurally-malformed request → the mock records **zero** calls.
- A well-formed request with a bad secret → the mock records **at most the one** call needed to
  fetch the org's own secret for comparison (never a second call).

## 3. Regression: prove CloudWatch/Datadog are untouched

```bash
pnpm nx run core-api:test:integration -- trigger.integration-spec
```

Must pass with **zero** modification to that file (`git diff` on it should be empty after this
feature lands).

## 4. Follow the admin setup doc end-to-end

Against a local `dev:up` environment (or the live `dev` AWS environment):

1. Open `docs/integrations/paging-tool-setup.md`.
2. Follow the PagerDuty section: locate the org's ingest URL + secret (via the integrations page,
   feature 041), configure a PagerDuty Webhooks v3 subscription pointed at it, and send PagerDuty's
   own test-event feature.
3. Confirm a Landfall incident opens within a few seconds.
4. Repeat for Opsgenie's action-webhook test-send feature.
5. Record the pass/fail of each step in this story's implementation PR description (SC-003).

## 5. What "done" looks like

- [ ] Both hardening integration suites green, covering all four request classes from
      `contracts/ingest-hardening.md`.
- [ ] The no-DB-on-early-reject unit assertion green for both providers.
- [ ] `trigger.integration-spec.ts` unchanged and green.
- [ ] `docs/integrations/paging-tool-setup.md` written and manually walked end-to-end per §4.
