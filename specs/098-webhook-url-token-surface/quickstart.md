# Quickstart: Webhook URL + Ingest-Token Surface for Alert Sources

## Prerequisites

- Local dev stack up (`pnpm dev:up && pnpm nx serve core-api && pnpm nx serve web`).
- An organization with at least one member logged in as owner/admin.
- No dependency on story #229/#320/#321 for the core mint/display/rotate flow — only the
  Coralogix/Grafana rows in the alert-source indicator depend on #321 landing.

## Manual smoke test

1. Open the integrations page for an organization with no ingest token yet minted.
2. Verify each connected provider shows a clear "can open an incident" / "cannot" indicator.
3. Choose to connect an alert source; verify the webhook URL shown matches the real
   `POST /triggers` route for this deployment (check `apps/core-api`'s configured base URL).
4. Mint a token; verify it is shown exactly once with "cannot be retrieved again" copy.
5. Copy the displayed URL and token; POST a real Datadog- or CloudWatch-shaped payload to it with
   a plain HTTP client (e.g., `curl`); verify a 201 and a new incident.
6. Reload the integrations page; verify the raw token is nowhere shown again — only a "re-issue"
   action is offered.
7. Trigger re-issue; verify the consequence ("every already-configured provider stops working
   until updated") is shown before the confirm button is enabled/clicked.
8. Confirm re-issue; verify the OLD token no longer authenticates a `POST /triggers` call.
9. Sign in as a non-admin member; verify the mint/rotate controls are absent, and a direct API
   call to the mint endpoint with that session is refused and produces an audit entry.

## Automated coverage

- `libs/triggers/test/ingest-capability.spec.ts` — pure derivation function.
- `apps/core-api/test/integration/integrations.integration-spec.ts` (extended) —
  `canOpenIncident` correctness + the real-URL end-to-end POST (SC-003).
- A web component test for `AlertSourcePanel` — mint-once display, rotate-warning gating, and the
  no-raw-id scan (FR-008).
