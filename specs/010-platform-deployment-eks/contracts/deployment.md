# Contract: Platform Deployment (010)
- **Images**: `${registry}/${service}:${tag}` for service ∈ {gateway, core-api, billing,
  sandbox-worker, web}. Built by `.github/workflows/release.yml` (matrix). Push gated on creds.
- **Chart**: `helm lint deploy/helm/landfall` passes; `helm template` renders Deployment+Service(+HPA)
  per service + an Ingress when `ingress.enabled`. Backend services get ConfigMap env + Secret refs.
- **App-of-apps**: `deploy/argocd/app-of-apps.yaml` → `deploy/argocd/apps/*.yaml`, each an Argo CD
  Application referencing a pinned Artifact Hub chart for a supporting OSS component.
- **Gate**: helm lint + helm template (offline) + a Dockerfile per service + existing typecheck/test.
