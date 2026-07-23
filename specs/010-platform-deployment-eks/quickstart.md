# Quickstart: Platform Deployment (010)
## Validate (the gate — offline)
```
helm lint deploy/helm/landfall
helm template landfall deploy/helm/landfall | head        # renders all services incl. sandbox-worker
ls deploy/docker/*.Dockerfile                              # one per service
```
## Build an image (local)
```
docker build -f deploy/docker/core-api.Dockerfile -t landfall/core-api:dev .
```
## Deploy (human, out of scope for the autopilot)
Configure registry + cluster creds, push images, `argocd app sync` the app-of-apps (supporting OSS from
Artifact Hub) then the landfall umbrella chart. The autopilot never wires real creds or deploys.
