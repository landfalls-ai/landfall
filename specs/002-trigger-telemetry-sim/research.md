# Phase 0 Research & Technology Decisions — Trigger Gateway + Telemetry & Simulation Harness

**Feature**: `002-trigger-telemetry-sim` · **Date**: 2026-07-22

Records the technology decisions and the buy-vs-build evidence (constitution Principle I). Builds on feature 001's stack; only new/feature-specific choices are recorded.

---

## 1. AWS emulation — *Adopt (LocalStack)*
- **Decision**: **LocalStack** emulates the AWS services the scenario needs (CloudFront, CloudWatch, CloudWatch Logs, ELBv2/ALB, ECS, WAF, CloudTrail, S3) behind real AWS endpoints. Run as a container in `deploy/docker` and, for tests, via the **Testcontainers LocalStack module**.
- **Rationale**: §13 designates LocalStack as the primary harness; because the CloudWatch/AWS adapter makes **real AWS SDK calls** against it (endpoint override only), we validate the *actual* integration code, not a stub. No production AWS account or credentials (SC-006).
- **Alternatives**: **Moto** (lighter, in-process) — kept as an option for fast unit-level mocking, but LocalStack is primary for the realistic end-to-end path; **real AWS** (rejected for Phase 0 — cost, risk, and no need). 

## 2. AWS access — *Adopt (AWS SDK v3, read clients only)*
- **Decision**: `@aws-sdk/client-{cloudwatch,cloudwatch-logs,elastic-load-balancing-v2,ecs,cloudfront,cloudtrail}` v3, instantiated with an **endpoint override** (`AWS_ENDPOINT_URL` / client `endpoint`) pointing at LocalStack and dummy creds locally. The product adapters call **read** operations only (GetMetricData/GetMetricStatistics, FilterLogEvents, DescribeTargetHealth, DescribeServices, Get/List for CloudFront/CloudTrail).
- **Rationale**: v3 is modular (only read clients imported), endpoint-configurable (config-not-code switch to real AWS per FR-009), and the same SDK path works against LocalStack and prod.
- **Read-only enforcement**: adapters import and expose only read commands; no `Put*`/`Delete*`/`Update*` on the product path (FR-007/FR-022). (The **simulator** is separate — see §5.)

## 3. Datadog access — *Adopt (Datadog API client, read; mock endpoint for the sim)*
- **Decision**: `@datadog/datadog-api-client` for read APIs (metrics query, logs search), with a **configurable base URL**. For the simulation, point it at a **mock Datadog HTTP endpoint** (WireMock/Prism-style) seeded by the scenario; in prod it points at Datadog with proxied credentials.
- **Rationale**: §13 calls for mock Datadog endpoints for the DD adapter; the official client keeps the prod path real. The canonical CloudFront scenario is CloudWatch-centric, so the DD adapter is implemented + tested against the mock but is secondary for Phase 0.
- **Alternatives**: raw HTTP to Datadog (more code); skipping DD entirely (rejected — §11 decision 2 wants both adapters normalized from the start).

## 4. Credential proxy — *Core-build (thin)*
- **Decision**: a **credential-proxy** in `@landfall/signals` resolves source credentials from the **secret store** (External Secrets in prod; dummy/LocalStack creds in dev) and owns the SDK/DD clients. Callers pass **queries only** (entity, window, filter) and receive normalized results; they never receive or hold source/prod credentials (FR-008, PRODUCT_PLAN §4.5). This is the seam feature 003's **sandboxed** code will call — the sandbox gets query access, never creds.
- **Rationale**: least-privilege + isolation (Principle II); essential precondition for safely running agent-generated code later (003). Thin wrapper, not a new product — the heavy lifting is adopted SDKs.
- **Alternatives**: pass creds to callers (rejected — violates §4.5 and makes the future sandbox unsafe); a separate proxy *service* (deferred — an in-lib proxy suffices now; can be extracted if BYOA/MCP needs a network boundary).

## 5. Telemetry simulator — *Core-build (dev/CI only)*
- **Decision**: `@landfall/simulation` drives LocalStack to shape telemetry on a timeline: `PutMetricData` (CloudWatch series), `PutLogEvents` (CloudWatch Logs), register/deregister ALB targets (target-health 2/6), and a synthetic CloudTrail/change record for the "14:32 deploy". A **scenario runner** advances baseline → fault → recovery deterministically.
- **Key distinction**: the simulator **writes to the mock (LocalStack)** — this is the test double, not a real system — so it does **not** violate the read-only guardrail, which governs the *product adapters*. `@landfall/simulation` is dev/CI-only and never imported by a production path (enforced by keeping it a separate lib; see plan Complexity Tracking).
- **Determinism**: timestamps and any randomness are injected/seeded (no wall-clock/`Math.random` in scenario logic) so runs are replayable (SC-008) — the same discipline the sandbox engine (003) will need.
- **Alternatives**: hand-seeded fixtures (not realistic, doesn't exercise the adapter path); a full synthetic-traffic generator (overkill for Phase 0).

## 6. Scenario & eval framework — *Core-build on Jest + Testcontainers*
- **Decision**: scenarios are typed definitions (`scenarios/cloudfront-5xx.ts`); the golden scenario runs as an **eval** in the existing `test:integration` target/CI job, using the **Testcontainers LocalStack module** to stand up AWS emulation, running the scenario, and asserting facts through the `@landfall/signals` read layer (entity resolved, root-cause signals present in the fault window, recovery observed). A deliberately-broken run fails with a clear reason (FR-018/019).
- **Rationale**: §13 + constitution Principle VII — scenarios double as the deterministic eval/regression suite; reuse the CI integration job already built in feature 001.
- **Alternatives**: a bespoke eval runner (unneeded — Jest + assertions suffice for Phase 0; a richer agent-eval harness can build on this when the agent lands).

## 7. Trigger normalization & auth — *Core-build*
- **Decision**: the trigger gateway parses **Datadog webhook** and **CloudWatch-alarm (SNS)** payload shapes plus a **manual** trigger into a common trigger model, resolves the affected entity and a proposed severity via **deterministic rules** from the payload (Phase 0; blast-radius/ML later), and creates the incident + first timeline event via the existing backbone. Automated sources authenticate with a **per-tenant ingest token** (hashed, reusing the SCIM-token pattern from feature 001); manual triggers use the user session.
- **Rationale**: keeps war-room creation real (FR-016) and consistent with the platform's existing per-tenant token + tenancy/audit primitives. Explicitly **no dedup/correlation** (clarified out of scope).
- **Alternatives**: signed webhooks/HMAC (per-source schemes; deferred — ingest token is simpler and consistent); a generic rules engine for entity resolution (overkill for one scenario).

## 8. Reuse from feature 001
- Incidents + append-only **timeline** (event backbone), **realtime** fan-out, **tenancy/auth** (TenantContext, per-tenant token pattern), **audit** (interceptor + hash chain), **outbox/CQRS**, config, and the **integration-test harness** (Testcontainers + the `test:integration` CI job). This feature adds the trigger/telemetry/sim layer on top; no new datastore.

## Residual notes
- **DB change**: add `trigger_ingest_token_hash` to `organizations` (migration). Optional `scenario_runs`/eval-result records are dev/CI convenience — kept minimal.
- **Read-only assurance** is both structural (adapter surface) and tested (SC-004/SC-005 assert no reachable mutation + no caller-held creds).
- All Technical-Context unknowns resolved; none remain open.
