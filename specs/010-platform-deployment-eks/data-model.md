# Data Model: Platform Deployment (010)
No application data. Infra artifacts only:
- **Dockerfile** per service (builder + runtime stages; EXPOSE its port).
- **Helm values.services.<name>** entry (port, replicas, usesBackendEnv, probes, hpa).
- **Ingress** rules (host → service:port), toggled by `values.ingress.enabled`.
- **Argo CD Application** per OSS dep: {repoURL (Artifact Hub), chart, targetRevision (pinned), values}.
- **GitHub Actions** jobs: build-matrix(service) + helm(lint,package).
Invariants: no secrets in images/ConfigMap; helm renders offline; every deployable has a Dockerfile.
