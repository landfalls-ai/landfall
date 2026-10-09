# Quickstart: Automatic architecture mapping

## Prerequisite note (implementation-time, not now)

This feature's Mapping Pass calls `ArchitectureMapWritePort`
(`contracts/architecture-map-write-port.md`), owned by the sibling `20260825-architecture-map`
feature. Two ways to run this quickstart, depending on what has shipped by the time you run it:

- **Sibling feature shipped**: use its real `ArchitectureMapWritePort` implementation and its
  own map-viewing UI/API to see the results end to end.
- **Sibling feature not yet shipped** (the state as of this plan): inject the in-memory fake
  implementation this feature's own test suite uses (`FakeArchitectureMapWritePort`, records
  every `upsertDerived`/`markNotObserved` call for assertions) and inspect its recorded calls
  directly — this is how this feature's own contract/integration tests validate behavior
  without depending on the sibling's schedule.

## 1. Seed a reference environment

Per constitution Definition-of-Done item 5 and SC-002's "hand-verified reference environment":

```bash
pnpm dev:up   # Postgres, Redis, etc.
```

**Corrected 2026-09-10 (senior design review S7, research R19)**: the AWS side of this
reference environment is **not** a LocalStack-seeded account — ECS/ELBv2 data-plane operations
are Pro-gated and unemulated on LocalStack Community (confirmed independently in
`libs/simulation/README.md` and elsewhere in this repo), and no ECS/ELB data-seeding code exists
in this codebase to build on even if it were. Instead, feed `AwsInferenceService` a **stubbed
`CloudWatchPlugin`** (the same `stubbedPlugin()` pattern `cloudwatch.conformance.spec.ts` already
uses for the two existing Pro-gated operations) scripted with a known topology
(`contracts/aws-inventory-read-operations.md`'s Independent Test): two ECS clusters (`prod` with
services `checkout`, `orders`; `staging` empty), one ALB with one target group pointed at
`checkout`. This still satisfies Definition-of-Done item 5's actual requirement ("no real
credentials") — a stub needs none — just not via literal LocalStack emulation.

Connect a GitHub App installation (or the existing fixture installation used by
`github-repo-mapping.service.spec.ts`) with two repositories: one `checkout-service` repo
declaring `stripe` in `package.json`, one unrelated repo with no vendor manifest entries.

Connect both as this org's `aws` and `github` integrations exactly as `IntegrationsController
.configure` already does (`POST /o/:slug/integrations/aws/configure`,
`POST /o/:slug/integrations/github/configure` — no new configuration flow, FR-003 reuses the
existing wizard).

## 2. Trigger a mapping pass

Either wait for `connection-changed` to fire automatically right after step 1's `configure`
calls succeed, or trigger on demand:

```bash
curl -X POST http://localhost:3001/o/acme/architecture/mapping-passes \
  -H "Authorization: Bearer <admin session token>"
# => 202 { "mappingPassId": "...", "status": "running" }
```

**Corrected 2026-09-10 (senior design review M6, research R16)**: this `POST` only creates the
`MappingPass` row and enqueues an `architecture.mapping-pass.requested` event — it does not run
the pass itself, which core-api's own process never does. A `background-worker` process (running
`BACKGROUND_ROLES` including `reactors`) must be running locally (`pnpm nx serve core-api` with
`APP_ENTRY=worker.main.js`/the dedicated worker script, per `deploy/aws/.../docker-compose.yml
.tftpl`'s four-process shape) for the row to ever leave `status: 'running'` — the same
requirement `DIAGNOSIS_EXECUTION=queue` already has for diagnosis runs.

## 3. Inspect the result

```bash
curl http://localhost:3001/o/acme/architecture/mapping-passes/<id> \
  -H "Authorization: Bearer <admin session token>"
```

Confirm (User Story 1, Acceptance Scenarios 1–4):

- `status: "completed"`.
- `providerBudgets` shows non-zero `callsUsed` for both `aws` and `github`, each well under
  the 500-call default budget for this small fixture inventory.
- `summary.elementsWritten` includes `checkout` and `orders` as ECS-derived elements, one
  Stripe external-dependency element from the GitHub-side inference, and one relationship
  (`checkout` → the ALB target group it's registered behind).
- Every derived element, read via the sibling's map view (or the fake port's recorded calls),
  carries `confidenceState: 'unconfirmed'` and at least one attestation referencing a real
  `Observation` row with the exact provider/operation/params that produced it (FR-005, SC-003).

## 4. Confirm a rescrape converges rather than duplicates (User Story 3)

Add a third ECS service (`payments`) to the `prod` cluster in LocalStack; remove the `orders`
service. Trigger a second pass the same way as step 2.

```bash
curl http://localhost:3001/o/acme/architecture/mapping-passes/<second-id>
```

Confirm: `payments` appears as a new element; `orders` is **not** deleted from the map, but the
sibling's map view (or the fake port's `markNotObserved` call log) shows it recorded as no
longer observed as of this pass (FR-016); `checkout`'s existing element is revised in place
(same `subjectKey`, same underlying row), not duplicated (FR-015).

## 5. Confirm a human correction survives a rescrape (SC-004)

Using the sibling feature's correction UI/API, correct the `checkout` element's derived name.
Trigger a third mapping pass with no environment change. Confirm the correction is unchanged
and — if the corrected field differs from what this pass would have derived — a `Conflict` is
raised (per `architecture-map-write-port.md`'s `conflict: true` result) rather than the
correction being silently overwritten.

## 6. Confirm budget exhaustion behavior (User Story 5, FR-017)

Lower the per-provider budget to an artificially small value (e.g. 2) for a test organization
with more than 2 AWS reads planned. Trigger a pass. Confirm: `status: "partial"`,
`providerBudgets.aws.callsUsed === providerBudgets.aws.budget`, `skipped` names the reads that
were not attempted, and the reads that did complete before the budget was reached are still
present in the resulting map content (never discarded).

## 7. Confirm audit coverage (FR-018/FR-019)

Query `AuditLogEntry` for `actorType`/`actorId` matching this feature's system actor
(`'system:architecture-mapper'`, research R10) and confirm one entry exists per pass with
`outcome` matching the pass's terminal `status` and `metadata` carrying the same
`providerBudgets`/`summary` the `GET :id` response shows — a Landfall operator (or the
organization's own admin) never needs direct database access to answer "did this run, and what
did it do."
