# Autopilot roadmap — the ordered feature backlog

The autopilot builds these in order, one full SDD cycle per feature (see `runbook.md`).
Grounded in `PRODUCT_PLAN.md` §4 (agentic core), §4.3 (the crew), §4.5 (BYOA/CLI), and §9 (roadmap
phases). Each entry is a *seed*: the autopilot expands it into a real spec via `/speckit-specify`.
Edit/reorder freely — the autopilot always reads the top uncompleted entry.

## Done (merged to `main`)
- **001 base-infrastructure** — monorepo, tenancy, auth/OIDC/SCIM, RBAC+OpenFGA, billing, event
  backbone, realtime, audit, RLS.
- **002 trigger-telemetry-sim** — trigger gateway + read-only credential-proxied raw-data plugins +
  LocalStack CloudFront-5xx simulation harness.
- **003 dashboard-engine** — server-side WASM sandbox that safely runs agent-generated widget code
  (build/validate/sign/execute + self-debug + typed widget contracts).
- **004 diagnosis-agent** — Strands agent (Claude/Qwen) investigates via 002, builds the dashboard,
  hypothesis + approval-gated proposal; live on local Ollama; in the real app (core-api + web).

## Backlog (autopilot builds top-down)
1. **005 remediation-agent** — Phase 2 guardrailed action: take an APPROVED proposal → dry-run →
   execute via a write-capable, least-privilege, credential-proxied adapter → verify recovery. The
   product's approval-gate-always stays absolute. (Seed: `specs/NEXT-SPEC.md`.)
2. **006 diagnosis-canvas-wiring** — close the 004↔003 loop: the agent's `add_widget` drives the
   feature-003 engine for real (compile→validate→sign→sandbox-execute→contract-check + self-debug),
   and the web renders the *executed* widget data (not representative series). Data via 002 plugins.
3. **007 scribe-agent** — maintains the trail and drafts the postmortem from the timeline at
   resolution (read-only; §4.3, §9 Phase-1 "postmortem-for-free").
4. **008 comms-agent** — drafts status-page + stakeholder updates, keeps severity/ETA current;
   Slack/Teams mirror of the room (§4.3, §9 Phase-1/2).
5. **009 orchestrator-crew** — the multi-agent Orchestrator routing between Diagnosis/Remediation/
   Comms/Scribe with shared incident state + context packs (§4.3, §4.7).
6. **010 platform-deployment-eks** — productionize the deployment to an **AWS EKS** cluster:
   - **Docker images for ALL services** — multi-stage, non-root, minimal: `gateway`, `core-api`,
     `billing`, `web`, and `sandbox-worker` (the last has no Dockerfile yet). Built, tested, and
     **pushed by GitHub Actions CI/CD** to a registry (GHCR or ECR), tagged by git SHA.
   - **First-party Helm chart for our services** — extend `deploy/helm/landfall` (per-service
     Deployment/Service/HPA, `/health/live`+`/health/ready` probes, replicas≥2, config via
     `@landfall/config`, secrets via **External Secrets Operator** → AWS Secrets Manager, a DB
     migration/`prisma` job, the NATS/OpenFGA/Redis wiring). Packaged + published by CI.
   - **Supporting OSS via Artifact Hub charts** — Keycloak, OpenFGA, NATS/JetStream, PostgreSQL,
     Redis/Valkey, and the OTel/Prometheus/Grafana/Tempo stack are deployed using **community/
     official Helm charts from Artifact Hub** (as chart dependencies/subcharts or separate Argo CD
     apps), NOT hand-rolled — buy/adopt over build (Principle I, §14.4 CNCF map). Pin chart versions.
   - **GitHub Actions CI/CD** — build+lint+test → build/push images → `helm lint`/package/publish →
     Argo CD **app-of-apps** syncs to EKS (extends `deploy/argocd/`, `deploy/external-secrets/`).
   Builds on the existing `deploy/` scaffolding. §6 stack · §14.4 CNCF · Principle III (K8s/scale).
7. **011 byoa-cli-mcp** — multiple **edge agents** (one per team member), each getting incident
   context via a local **Edge Bridge** (per-participant local MCP over stdio) connected to the same
   central Landfall incident stream (the shared source of truth); the `warroom` CLI + read-only,
   credential-proxied MCP tools; a single hosted/shared MCP endpoint is a deferred reduced-capability
   mode. Full architecture already specified in **`EDGE_AGENT_INTEGRATION.md`** (repo root). §4.5–4.6.
8. **012 multi-source-triggers** — Datadog/Coralogix/Grafana trigger sources + on-call paging + join
   links + similar-incident retrieval (§9 Phase-1 breadth; §11 decision 2 plugin order).

## Guardrails baked into every feature (from the constitution)
- Buy/adopt over build (Principle I) · security & tenant isolation first (II) · scale/stateless (III)
  · event-sourced + provenance (IV) · **human-in-the-loop: agents the product ships propose, never
  execute unattended (V)** · monorepo/NestJS (VI) · spec-driven + tests/evals as gates (VII).
- Every plan MUST pass the Constitution Check; deviations justified in Complexity Tracking.
