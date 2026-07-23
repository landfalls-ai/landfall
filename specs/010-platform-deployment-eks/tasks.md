# Tasks: Platform Deployment (EKS) — 010
MVP = US1 (images + rendering chart). Gate = helm lint/template + Dockerfile presence + typecheck/test.
## Phase 1: Setup
- [x] T001 Confirm existing deploy scaffold + `helm` availability.
## Phase 2: Foundational (US1) 🎯 MVP
- [x] T002 `deploy/docker/sandbox-worker.Dockerfile` (mirror core-api; port 3005).
- [x] T003 Add `sandbox-worker` to `deploy/helm/landfall/values.yaml` services (port 3005, usesBackendEnv).
- [x] T004 `deploy/helm/landfall/templates/ingress.yaml` + `values.ingress` (host-routed, toggled).
- [x] T005 `helm lint` + `helm template` render cleanly for all 5 services (the gate).
## Phase 3: US2 — CI build/release
- [x] T006 `.github/workflows/release.yml` — build image per service (matrix) + helm lint/package (push gated on creds).
- [x] T007 Add a `helm lint` step to `.github/workflows/ci.yml`.
## Phase 4: US3 — supporting OSS via Artifact Hub
- [x] T008 `deploy/argocd/apps/*.yaml` (keycloak/openfga/nats/postgresql/redis/otel, pinned) + `app-of-apps.yaml`.
## Phase 5: Polish
- [x] T009 Docs: `deploy/README.md` note on build/render/deploy + the no-autonomous-deploy guardrail.
## Gate
- `helm lint deploy/helm/landfall` + `helm template` + `ls deploy/docker/*.Dockerfile` + `pnpm nx run-many -t typecheck`.
