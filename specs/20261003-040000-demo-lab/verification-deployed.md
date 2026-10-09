# The demo lab, built and rehearsed (2026-10-04)

Built the night before a live demo, as plan "Build v1" with the differences recorded there. How to run
it: `demos/lab/README.md`.

## What exists

| Piece | State |
|---|---|
| `deploy/aws/envs/agent-registry` | applied: ECR Public `public.ecr.aws/r9i3z7v6`, both agents and their charts (amd64, arm64), the shop |
| `deploy/aws/envs/demo-lab` | applied: VPC `10.77.0.0/16`, instance `i-024eab1de4d97af36` (`m7i-flex.large`), Elastic IP behind `lab`, `k8s.lab` and `mysql.lab.landfalls.ai`, the stale-lab stopper Lambda |
| Landfall, org `landfall` | connections `kubernetes/lab` and `mysql/shop-db`, tokens in SSM `/landfall-lab/agent-token/*` |

## Rehearsals on production

| Room | Result | What it found |
|---|---|---|
| 172 | Beacon gave up after 48 s | Bedrock throttling: this account is held at 10 requests a minute for Haiku 4.5. Fixed in #2333 (adaptive retries) |
| 173 | concluded in 64 s, 0.95 | right cause, but the room read the production account's CloudTrail, including the lab's own SSM command (a spoiler, and production data in a room a guest can see) |
| 174 | gave up | the room was scoped to the lab, but Beacon ignored the scope: it searched GitHub code and overflowed the model's context. Fixed in #2334 (Beacon reads the room's catalog) |
| 175 | concluded in 48 s | read only the cluster and the database; five widgets; fast and durable fix suggested. A replicas stat stayed at 0 after the fix: fixed in #2335 (workload status has a numeric shape); the same widget then read 2 |

All four rooms were archived, so the Company second brain learned nothing from them.

## Also verified

- Guest access from outside AWS: a 4-hour read-only kubeconfig against `k8s.lab.landfalls.ai:6443` read
  the shop's pods and was refused secrets and `kube-system`; a read-only MySQL login over TLS on
  `mysql.lab.landfalls.ai:3306` read the orders and was refused `DELETE`. Revoked afterwards.
- Stop and start: the k3s container does not survive MiniStack's restart; `lab up` now rebuilds the
  cluster, re-binds the agent and redeploys the shop (#2336), checked with real stops and starts.

## Screenshots

`screenshots/01` and `02`: both agents connected from the lab. `03`: room 175 after Beacon concluded, the
scope chips above the composer. `04`: the same room after the fix.

## Open

- The Bedrock quota (a support case in the AWS console).
- Tool results have no size cap before they reach the model; an unscoped room can still overflow on a
  large code search.
- The `landfall` organization's Coralogix, Prometheus and Loki connections fail every read (a JSON parse
  error, and http URLs the SSRF guard refuses). Not the lab's, but visible in any unscoped room.
