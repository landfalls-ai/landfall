# Next spec (seed for /speckit-specify) — 017 platform-deploy-validation

Validate the feature-010 Helm chart on a LOCAL Kubernetes cluster and add a prod-safety guard for the
remediation write adapter.

Must include:
- **Local-cluster validation ONLY**: use the rancher-desktop or docker-desktop kube context — NEVER the
  real AWS EKS contexts (the machine's kubeconfig has real esh-* clusters; do not touch them). Detect the
  context and refuse if it is not local.
- `helm lint` + `helm template` (already gated) + a **`helm install --dry-run`** (server-side if a local
  cluster is reachable, else client) as a smoke; optionally `kubectl apply --dry-run=server` a rendered
  manifest to a local namespace. Document the steps in deploy/README.
- **REMEDIATION_ALLOW_PROD safety guard**: the AwsRemediationAdapter (007) must REFUSE a non-LocalStack
  (production-looking) endpoint unless `REMEDIATION_ALLOW_PROD=true` is explicitly set — so a
  misconfigured prod endpoint fails closed. Unit-test the guard.

Guardrails: no real deploy, no real registry push, no real cloud/secret creds; local context only. The
autopilot must STOP + blockedOn rather than touch a real cluster. Gate: helm lint/template + the
REMEDIATION_ALLOW_PROD guard unit test + typecheck. specs/017/{spec,tasks}.md first.
