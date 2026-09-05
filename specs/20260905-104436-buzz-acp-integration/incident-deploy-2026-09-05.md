# Deploy incident, 2026-09-05: production API down for about 40 minutes after PR #2185 merged

**Impact.** `api.landfalls.ai` stopped answering (TLS never completed) from roughly 11:58 UTC
until 12:26 UTC, when the instance was rebooted; the app and docs static sites stayed up. No
data was lost. The Buzz code was not running during the outage: the image pull never
completed, so the reboot brought yesterday's containers back and the API recovered on the old
build. The new build was then rolled out by hand, one service at a time, and verified at
12:53 UTC (migration `0056_buzz_integration` recorded, both images from the 11:46 UTC build).

**Timeline (UTC).**
- 11:44 PR #2185 squash-merged to `dev`; `deploy-aws-dev` builds and pushes both images.
- 11:47 the workflow's "Redeploy containers via SSM" step sends `docker compose pull` +
  `docker compose up -d --remove-orphans` to `i-082280f57dc7e0dfd` (t4g.small, 1.8 GB RAM,
  no swap, ten containers of which five are Node).
- 11:58 last SSM agent heartbeat. From here the host accepts TCP on 443 but never completes a
  TLS handshake; EC2 hardware status checks stay green; CPU stays around 30 percent.
- 12:03 the workflow gives up (`STRICT=true`, command still `InProgress`).
- 12:12 diagnosis: SSM command never started executing, a fresh read-only command stays
  `Pending`, Session Manager reports `TargetNotConnected`, agent ping flips to
  `ConnectionLost`. No SSH exists by design. Conclusion: userland wedged, most likely memory
  exhaustion while decompressing two ~1 GB images and recreating five Node services at once.
- 12:23 operator approves a reboot; 12:26 SSM back online; 12:27 readiness 200 on the old build.
- 12:29 confirmed the running core-api image was built 2026-09-04 16:40 UTC (55 migrations).
- 12:50 operator approves the staged rollout: 2 GB swapfile added (persisted in fstab), pull
  `core-api`, recreate it alone (boot applies `0056`), recreate `trigger-ingest`,
  `realtime-gateway`, `background-worker` one at a time waiting for health (each healthy in
  30 s), then `sandbox-worker`, then prune (2.0 GB reclaimed). Swap absorbed 270 to 370 MB
  during the bursts.
- 12:53 verified from outside and inside; incident over.

**Root cause.** The redeploy step recreates every changed service simultaneously on a host
with no memory headroom and no swap. It had worked three times the day before by luck.

**Fixes (this PR).** The workflow now pulls, then recreates services one at a time and waits
for each health check, core-api first; the Terraform redeploy path (`redeploy_commands` in the
app_instance module) provisions the 2 GB swapfile idempotently, so the hand-added swap on the
current instance is no longer drift and no instance replacement is needed (putting it in
`user_data` would have forced one, per review).

**Follow-ups (recorded in `specs/OPEN-WORK.md`).** Size the instance for its container count
or move the Node workers off it; add memory and disk metrics (the CloudWatch agent is not
installed, so there was no `mem_used_percent` to look at); give the redeploy step a per-command
timeout shorter than the workflow's so a hung host fails fast instead of holding the SSM queue.
