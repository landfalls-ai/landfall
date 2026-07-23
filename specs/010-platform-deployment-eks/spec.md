# Feature Specification: Platform Deployment (EKS)

**Feature Branch**: `010-platform-deployment-eks` | **Created**: 2026-07-23 | **Status**: Draft
**Input**: Productionize Landfall to AWS EKS — container images for every service, a first-party Helm
chart, GitHub Actions build/release, and supporting OSS pulled from Artifact Hub (not hand-rolled).

## Clarifications
### Session 2026-07-23
- Q: Deploy to a real cluster in this feature? → A: **No.** Produce the images/chart/workflows/OSS
  references; a human runs the actual deploy. The autopilot MUST NOT push to a real registry, deploy to
  a live cluster, or wire cloud/secret credentials (external-creds/irreversible-infra).
- Q: Supporting OSS — vendor or reference? → A: **Reference** Artifact Hub community/official charts
  (Keycloak, OpenFGA, NATS, Postgres, Redis/Valkey, OTel) as an **Argo CD app-of-apps**, pinned — not
  re-implemented (Principle I). Kept out of our umbrella chart so it lints/renders offline.
- Q: What is the gate for infra? → A: `helm lint` + `helm template` (renders cleanly) + Dockerfile
  presence for every service + the existing typecheck/test. (kubeconform when available.)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every service has a production image + renders in the chart (Priority: P1)
An operator can build a container image for each deployable service and render the umbrella Helm chart
to valid Kubernetes manifests for all of them.

**Why**: This is the MVP — without images + a rendering chart there is nothing to deploy.
**Independent Test**: Every `apps/*` deployable has a Dockerfile; `helm template deploy/helm/landfall`
renders a Deployment + Service (+ HPA) for each service including `sandbox-worker`, with no errors.

**Acceptance Scenarios**:
1. **Given** the repo, **When** `helm template`/`helm lint` runs, **Then** it succeeds and emits a
   Deployment + Service for gateway, core-api, billing, sandbox-worker, and web.
2. **Given** the Dockerfiles, **When** listed, **Then** one exists per deployable service.

### User Story 2 - CI builds + releases images and the chart (Priority: P2)
On a release, GitHub Actions builds and pushes an image per service and packages/lints the chart.
**Independent Test**: a release workflow exists with a matrix over the services + a helm lint/package job;
CI gains a `helm lint` step. (Actual push requires human-configured registry creds — not run here.)
**Acceptance Scenarios**:
1. **Given** a tag, **When** the release workflow runs, **Then** it builds each service image and
   packages the chart (push gated on configured credentials).

### User Story 3 - Supporting OSS comes from Artifact Hub (Priority: P3)
Keycloak/OpenFGA/NATS/Postgres/Redis/OTel are deployed from community/official charts, pinned, via an
Argo CD app-of-apps — not re-implemented.
**Independent Test**: app-of-apps manifests reference each OSS chart with a pinned version + repo URL;
YAML parses.

**Acceptance Scenarios**:
1. **Given** the deploy config, **When** inspected, **Then** each supporting dependency is an Argo CD
   Application pointing at an Artifact Hub chart with a pinned version.

### Edge Cases
- A new service is added → it must get a Dockerfile + a `services.<name>` entry or the chart under-deploys.
- Secrets are never baked into images or the ConfigMap — they come from the External Secrets Operator.
- `helm template` must render offline (no network) → supporting OSS is app-of-apps, not umbrella subcharts.

## Requirements *(mandatory)*
- **FR-001**: Every deployable service (`gateway`, `core-api`, `billing`, `sandbox-worker`, `web`) MUST
  have a multi-stage, non-root-capable Dockerfile exposing its port.
- **FR-002**: The first-party Helm chart MUST render a Deployment + Service (+ HPA where enabled) for
  every service, with readiness/liveness probes, resource requests/limits, and env from the shared
  ConfigMap + ExternalSecret for backend services.
- **FR-003**: The chart MUST include an **Ingress** (host-routed: API → gateway, app → web) toggled by
  values.
- **FR-004**: A **GitHub Actions** release workflow MUST build an image per service (matrix) and
  lint/package the chart; CI MUST gain a `helm lint` step. Image push + chart publish MUST be gated on
  human-configured registry credentials (not performed by the autopilot).
- **FR-005**: Supporting OSS (Keycloak/OpenFGA/NATS/Postgres/Redis/OTel) MUST be referenced from
  **Artifact Hub** community/official charts (pinned) via an Argo CD app-of-apps — NOT hand-rolled
  (Principle I).
- **FR-006**: `helm lint` + `helm template` MUST succeed offline (no network); secrets MUST NOT appear
  in images or the ConfigMap.
- **FR-007**: The autopilot MUST NOT deploy to a real cluster, push to a real registry, or wire real
  cloud/secret credentials (external-creds/irreversible-infra → STOP + blockedOn).

### Key Entities
- **Service image**: a container per deployable service, built from the Nx graph.
- **Umbrella Helm chart**: our first-party chart rendering all services (+ Ingress/HPA/config).
- **App-of-apps**: Argo CD Applications for the supporting OSS, each pinned to an Artifact Hub chart.
- **Release workflow**: CI that builds/pushes images + packages the chart.

## Success Criteria *(mandatory)*
- **SC-001**: `helm lint` passes and `helm template` renders a Deployment + Service for 100% of the 5
  services (incl. sandbox-worker) with 0 errors.
- **SC-002**: 100% of deployable services have a Dockerfile.
- **SC-003**: The release workflow defines a build step for 100% of services + a chart lint/package job.
- **SC-004**: 100% of supporting OSS dependencies are Artifact Hub chart references (pinned), 0
  hand-rolled.
- **SC-005**: 0 secrets in images or the ConfigMap; `helm template` succeeds offline.

## Assumptions
- The existing `deploy/` scaffold (Dockerfiles for 4 services, the umbrella chart, argocd app,
  external-secrets, observability) is extended, not replaced.
- Real registry/cluster/cloud credentials are human-configured; the autopilot produces artifacts only.
- EKS specifics (IAM, ALB controller, node groups) are environment config a human supplies; the chart is
  cluster-agnostic Kubernetes.
