# Next spec (seed for /speckit-specify) — 010 platform-deployment-eks

Productionize Landfall to **AWS EKS**: containerize every service and ship a first-party Helm chart,
with supporting OSS pulled from **Artifact Hub**, built + released by **GitHub Actions**. §6 · §14.4 ·
Constitution I (buy/adopt, CNCF-first) + III (scale).

Must include:
- **Multi-stage Dockerfiles** for ALL deployable services (`apps/gateway`, `core-api`, `billing`,
  `sandbox-worker`, `web`) — small, non-root, healthcheck'd; build via the Nx graph.
- **GitHub Actions** CI/CD: build + test + typecheck gate → build/push images to a registry (GHCR) on
  tag/merge → publish the Helm chart. Reuse the existing green gate.
- **First-party Helm chart** (`deploy/helm/landfall`) for our services: Deployments (stateless,
  horizontally scalable), Services, Ingress, HPA, config/secrets via env + mounted secrets (Vault/ESO
  later), readiness/liveness probes, per-tenant-safe config.
- **Supporting OSS via Artifact Hub** (NOT hand-rolled, Principle I): Keycloak/Ory, OpenFGA, NATS,
  Postgres, Redis/Valkey, OpenTelemetry collector — referenced as chart dependencies / an app-of-apps,
  pinned versions, values documented.
- **Argo CD app-of-apps** (optional) to sync the umbrella; builds on the existing `deploy/` scaffold.

Guardrails / autopilot notes: this is **infra/config**, largely NOT unit-testable — the gate is
`helm lint` + `helm template` (rendering) + `kubeconform`/`yamllint` + Dockerfile build validation, plus
the existing typecheck/test. Do NOT deploy to a real cluster, push to a real registry, or wire real
cloud/secret credentials autonomously (external-creds/irreversible-infra → STOP + blockedOn if a step
requires it). Produce the manifests + workflows + chart; a human runs the actual deploy.

EXCLUDES: 011 multi-source-triggers. Strong moment to ALSO land the standing booted-Nest integration
test (005–009) since CI is being set up here.
