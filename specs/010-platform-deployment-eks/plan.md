# Implementation Plan: Platform Deployment (EKS)

**Branch**: `010-platform-deployment-eks` | **Date**: 2026-07-23 | **Spec**: [spec.md](./spec.md)

## Summary
Complete the existing `deploy/` scaffold: add the missing **sandbox-worker** Dockerfile + chart entry,
an **Ingress** template, a **GitHub Actions release** workflow (build image per service + lint/package
the chart) + a `helm lint` CI step, and an **Argo CD app-of-apps** referencing supporting OSS from
Artifact Hub (pinned). Gate = `helm lint` + `helm template` (offline) + Dockerfile presence + existing
typecheck/test. No real deploy / registry push / credential wiring.

## Constitution Check
- **I buy/adopt, CNCF-first**: supporting OSS = Artifact Hub charts via app-of-apps (not hand-rolled).
  **PASS.**
- **II security**: secrets via External Secrets Operator only (not in images/ConfigMap); images
  non-root-capable. **PASS.**
- **III scale**: stateless Deployments + HPA + horizontal scale. **PASS.**
- **IV/V** unaffected (no runtime behavior change). **PASS.**
- **VI monorepo**: images built from the Nx graph; chart under `deploy/`. **PASS.**
- **VII gates**: helm lint/template + Dockerfile checks + existing CI. **PASS.**
**No violations.** Guardrail: no real deploy/registry/creds autonomously (external-creds/irreversible).

## Project Structure
```text
deploy/docker/sandbox-worker.Dockerfile        # NEW (mirrors core-api; port 3005)
deploy/helm/landfall/values.yaml               # + sandbox-worker service; + ingress values
deploy/helm/landfall/templates/ingress.yaml    # NEW (host-routed, toggled)
deploy/argocd/apps/*.yaml                       # NEW app-of-apps: keycloak/openfga/nats/postgres/redis/otel
deploy/argocd/app-of-apps.yaml                  # NEW root Application
.github/workflows/release.yml                  # NEW build+push images (matrix) + helm lint/package
.github/workflows/ci.yml                        # + helm lint step
```
**Structure Decision**: extend the scaffold; supporting OSS as app-of-apps (offline-lintable umbrella).

## Complexity Tracking
> No Constitution Check violations — section intentionally empty.
