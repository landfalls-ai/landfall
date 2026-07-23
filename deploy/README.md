
## Deploying to EKS (feature 010)

- **Images**: `deploy/docker/<service>.Dockerfile` for gateway, core-api, billing, sandbox-worker, web.
  Built (and, with configured registry creds, pushed) by `.github/workflows/release.yml` on a `v*` tag.
- **First-party chart**: `deploy/helm/landfall` renders a Deployment + Service (+ HPA, + Ingress when
  `ingress.enabled`) per service. Validate offline: `helm lint deploy/helm/landfall && helm template landfall deploy/helm/landfall`.
- **Supporting OSS (Artifact Hub)**: `deploy/argocd/app-of-apps.yaml` + `deploy/argocd/apps/*.yaml` —
  Keycloak, PostgreSQL, Redis, NATS, OpenFGA, OTel Collector as pinned Argo CD Applications (adopted, not
  hand-rolled — Principle I).
- **Secrets**: provisioned by the External Secrets Operator (`deploy/external-secrets/`); never baked
  into images or the ConfigMap.

**Guardrail**: CI/artifacts only. Pushing images, syncing to a real cluster, and wiring cloud/registry/
secret credentials are human steps — the autopilot never performs them.
