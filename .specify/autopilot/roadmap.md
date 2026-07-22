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
  hypothesis + approval-gated proposal (this IS the 'suggest remediation' capability); live on local Ollama; in the real app (core-api + web).

## Backlog (autopilot builds top-down) — refocused: the ACTIVE WAR ROOM
Focus (per product owner): Landfall is **not** about a central agent that executes remediation. It is
the **active war room** — it (a) surfaces **live incident data**, and (b) **consolidates the
collaborative debugging** of the people working the incident, each using their **own favorite edge
agent**. Remediation is **suggested only** (the Diagnosis Agent already proposes, approval-gated,
004); any action is **initiated by a person from their own edge agent**, never by a central execution
agent. (Dropped: a central Remediation-Agent execution feature and a central Orchestrator "crew" as
primary focuses — the model is decentralized people + their agents.)

1. **005 live-canvas-data** — the war room shows REAL LIVE DATA: wire the Diagnosis Agent's
   `add_widget` → the feature-003 engine for real (compile→validate→sign→sandbox-execute→
   contract-check + self-debug), and render the *executed* widget data with live refresh (002 plugins).
   Closes the 004↔003 loop so the canvas is genuinely live, not representative.
2. **006 edge-agent-consolidation** — THE headline. Multiple team members each join the incident with
   their favorite local agent via the **Edge Bridge** (per-participant MCP → the same central incident
   stream); each gets incident context and **consolidates** findings/evidence/hypotheses into one
   shared war room + timeline, with presence + per-participant sub-investigations. A member MAY
   initiate a *suggested* remediation from their own edge agent (propose-only, approval-gated) — no
   central execution. Full architecture: **`EDGE_AGENT_INTEGRATION.md`** (root). §4.5–4.6.
3. **007 scribe-consolidation** — maintains the consolidated trail and drafts a postmortem that
   summarizes **each participant's** investigation (read-only; §4.3–4.4, §9 Phase-1).
4. **008 comms-collaboration** — status-page + stakeholder update drafts; Slack/Teams mirror to keep
   the room's humans in sync (§4.3, §9 Phase-1/2).
5. **009 platform-deployment-eks** — productionize to **AWS EKS**: multi-stage Docker images for ALL
   services (incl. sandbox-worker) built+pushed by **GitHub Actions**; a first-party Helm chart for
   our services (extends `deploy/helm/landfall`); supporting OSS (Keycloak/OpenFGA/NATS/Postgres/
   Redis/observability) via **Artifact Hub** community/official charts, not hand-rolled (Principle I);
   Argo CD app-of-apps sync. Builds on existing `deploy/`. §6 · §14.4 · Principle III.
6. **010 multi-source-triggers** — Datadog/Coralogix/Grafana trigger sources + on-call paging + join
   links + similar-incident retrieval (§9 Phase-1 breadth).

## Guardrails baked into every feature (from the constitution)
- Buy/adopt over build (Principle I) · security & tenant isolation first (II) · scale/stateless (III)
  · event-sourced + provenance (IV) · **human-in-the-loop: agents the product ships propose, never
  execute unattended (V)** · monorepo/NestJS (VI) · spec-driven + tests/evals as gates (VII).
- Every plan MUST pass the Constitution Check; deviations justified in Complexity Tracking.
