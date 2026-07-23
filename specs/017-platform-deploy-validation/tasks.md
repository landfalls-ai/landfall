# Tasks: Platform Deploy Validation (017)
- [x] T001 endpointGuard (libs/remediation) — non-local endpoint fails closed unless REMEDIATION_ALLOW_PROD; unit-tested
- [x] T002 REMEDIATION_ALLOW_PROD config + getter; AwsRemediationAdapter refuses prod endpoints before any SDK call
- [x] T003 helm lint + helm template render clean (verified); deploy/README local-validation steps
- [ ] T004 (human) run `helm install --dry-run` on a LOCAL context (rancher/docker-desktop) — documented, not autopilot-run
