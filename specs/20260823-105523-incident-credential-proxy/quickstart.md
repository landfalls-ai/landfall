# Quickstart: Per-Incident Credential Proxy (Edge Bridge surface)

**Revision note (2026-08-23)**: rewritten to match the corrected design — one existing
route hardened, not a new one; connector surface deferred (`research.md` D4). No new local
infra required.

## 1. Connect an integration and open an incident

Standard onboarding flow (e.g. the local Grafana/Loki compose services already documented
by their own setup guides). Declare an incident so a war room exists.

## 2. Edge Bridge path (this feature's scope)

1. Join the incident as a non-guest edge investigator (`EdgeController`'s existing `join`
   route) — confirm a `SignalsProxyGrant` row is minted.
2. Call `POST /o/:slug/incidents/:id/plugins/:source/invoke` with a real
   `agentInstanceId`, e.g. `{ source: 'loki', operation: 'queryRange', params: { query:
   '{app="core-api"}' }, agentInstanceId: '<from join>' }`.
3. Confirm the response is the plugin's raw envelope and that no credential material
   appears in the request/response.
4. **Guest regression check** (the gap this feature closes, `research.md` D2): join as a
   guest (no org membership); confirm the same route now denies with `out-of-scope` —
   before this feature, a guest could call it successfully.
5. Call `leave`. Confirm a repeat query with the same `agentInstanceId` is denied.
6. Resolve the incident. Confirm a repeat query is denied within ~60s (SC-003), via the
   per-request incident-open check — this should hold even if the NATS revocation listener
   is deliberately stopped, since that listener is defense-in-depth, not the primary
   enforcement (`research.md` D5).

## 3. Audit verification

Query `GET /o/:slug/audit?incidentId=...&actorType=agent` (the new filters) and confirm
each entry's `metadata` names both the human and the agent instance, per `data-model.md`'s
extended `signal.invoke` shape — independently testable per `spec.md` User Story 2.

## 4. Timeline verification (FR-008)

Confirm the guest-denial and post-leave-denial calls above each produced one
`edge.signals.denied` event visible in the incident's own timeline, not only in the audit
log.

## Not covered by this pass (see `research.md` D4)

The hosted connector's `query_signals` tool and a `landfall-cli` MCP wrapper for the Edge
Bridge route are both out of scope here — the connector is deferred to a follow-up feature,
and the CLI-side wrapper is a separately sequenced PR in `landfalls-ai/landfall-cli` per
the established two-PR rhythm. This quickstart verifies the REST route directly.

## 5. Regression coverage

`pnpm nx run-many -t test:integration` — new spec files join the existing Testcontainers
suite (Postgres, Redis, NATS, OpenFGA, MailHog); no new infrastructure required.
