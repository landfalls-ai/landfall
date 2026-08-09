# Quickstart: Fingerprint Dedup

1. `pnpm nx run persistence:db:generate && pnpm nx run persistence:db:migrate:dev`.
2. `pnpm nx serve core-api`.
3. Issue an ingest token for a test org (`POST /o/:slug/triggers/ingest-token` or equivalent
   admin action).
4. Send a CloudWatch alarm payload for the same alarm name twice via `POST /triggers` with the
   ingest token. Verify `GET /o/:slug/incidents` shows exactly one incident, and its detail view
   shows a re-fire count of 2.
5. Send a CloudWatch payload for a DIFFERENT alarm name. Verify a second, independent incident
   appears.
6. Close the first incident through the war room. Send the original alarm's payload a third time.
   Verify a THIRD, distinct incident opens, and it references the first (closed) incident as its
   predecessor.
7. Repeat step 4's two-fire test against a Datadog webhook payload, a signed PagerDuty
   `incident.triggered` delivery, and an Opsgenie `Create` action — verify identical one-incident,
   count-2 outcomes for each (SC-002).
8. Fire the same fingerprint from two concurrent requests (e.g., `curl` launched in parallel) and
   verify exactly one incident results (SC-004).
