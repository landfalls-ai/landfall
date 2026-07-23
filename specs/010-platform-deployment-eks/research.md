# Research: Platform Deployment (010)

## D1 — Supporting OSS as an Argo CD app-of-apps (not umbrella subcharts)
**Decision**: Reference Keycloak/OpenFGA/NATS/Postgres/Redis/OTel as Argo CD Applications, each sourcing
a pinned Artifact Hub chart, under a root app-of-apps. **Rationale**: Principle I (adopt community
charts); keeps our first-party umbrella chart offline-lintable (no `helm dependency build` network
fetch); each OSS upgrades independently. **Rejected**: Chart.yaml `dependencies:` (breaks offline
`helm template`/`lint` unless vendored; couples upgrade cadence).

## D2 — Image push + chart publish gated on human creds
**Decision**: The release workflow BUILDS every service image + packages/lints the chart, but push to a
registry + publish are gated on repository-configured credentials (secrets) and are not exercised by the
autopilot. **Rationale**: external-creds/irreversible — the loop produces artifacts, a human releases.
**Rejected**: wiring GHCR/ECR creds now.

## D3 — sandbox-worker is a standard HTTP service
**Decision**: It's a NestJS app on PORT 3005 with the shared health endpoints, so it uses the same chart
entry pattern (usesBackendEnv + /health probes) and a core-api-style Dockerfile. **Rationale**: matches
its actual entrypoint. **Rejected**: a bespoke worker manifest (unneeded; it serves HTTP health).
