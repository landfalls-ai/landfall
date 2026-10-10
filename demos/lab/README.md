# The demo lab

A real Kubernetes cluster and a real MySQL 8.4 in AWS, running a small shop, with the Landfall
Kubernetes agent and MySQL agent installed and connected to production Landfall. A scenario breaks
the shop; Landfall opens a room; Beacon and the people in it investigate through both agents.

Plan and decisions: `specs/20261003-040000-demo-lab/plan.md` ("Build v1"). Infrastructure:
`deploy/aws/envs/demo-lab` (the lab) and `deploy/aws/envs/agent-registry` (the public images).

## What runs where

| Piece | Where |
|---|---|
| Instance `landfall-demo-lab` | its own VPC in the production account, `m7i-flex.large` (the Free plan's largest type), Elastic IP `lab.landfalls.ai` |
| MiniStack 1.5.21 | on the instance, API on `127.0.0.1:4566` only |
| `shop-db`, MySQL 8.4 | created through MiniStack's RDS API; public as `mysql.lab.landfalls.ai:3306`, TLS required, root and the master user locked |
| `lab`, k3s v1.31 | created through MiniStack's EKS API; public as `k8s.lab.landfalls.ai:6443`, token authentication |
| The shop | namespace `shop`: `catalog` (2), `checkout-api` (2), `loadgen` (4 checkouts a second), Flyway migrations as Jobs; image `public.ecr.aws/r9i3z7v6/landfall-lab-shop` (`shop/`) |
| Kubernetes agent | Helm release `landfall-agent` in namespace `landfall`, from `oci://public.ecr.aws/r9i3z7v6/charts/landfall-agent`, connection `kubernetes/lab` |
| MySQL agent | Docker container `landfall-mysql-agent` on the instance, connection `mysql/shop-db` |
| Stale-lab stopper | Lambda every 15 minutes: stops the instance once `landfall:keep-until` has passed, or after 4 hours from its last start without one, or after 45 idle minutes |

Agent tokens are minted in Landfall by `lab.sh` and kept in SSM (`/landfall-lab/agent-token/*`); the
instance role reads only `/landfall-lab/*`. Lab passwords are generated on the instance
(`/opt/lab/secrets`, root only).

## Before a demo

```sh
cd demos/lab
./lab.sh up 6          # start it and keep it up for 6 hours
./lab.sh status        # the shop at 0% errors, both agents "connected"
./lab.sh reset         # only if a previous run left it broken
```

The Landfall CLI login must be fresh (`landfall login`), since `lab.sh` calls Landfall as you.

`up` takes about four minutes after the instance was stopped: MiniStack keeps the cluster's record across
a restart but not its k3s container, so `up` creates the cluster again, redeploys the shop at its starting
point, clears the cluster agent's binding (the new cluster has a new identity) and reinstalls both agents.
A guest kubeconfig made before a stop does not work after it; invite again.

## The demo

| Step | Command | What the room sees |
|---|---|---|
| 1. Break | `./lab.sh break schema` | Flyway V3 renames `orders.total_cents` to `amount_minor` ahead of the checkout change; checkout crash-loops, every order fails |
| 2. Alert | `./lab.sh alert` | a SEV2 room opens, scoped to the lab's cluster and database (both chips above the composer) and with both added to the investigation, and Beacon starts |
| 3. Investigate | (in the room) | Beacon reads the pods, events and rollout through the Kubernetes agent, and the schema change, the Flyway row, the 1054 errors and the failing statement through the MySQL agent |
| 4. Fix | `./lab.sh fix schema` | checkout 1.5.0 writes `amount_minor`; pods ready, errors stop (suggest only: a person runs the fix outside Landfall) |
| 5. Reset | `./lab.sh reset` | back to V2, ready for the next run |

A second scenario, `config`, rolls `catalog` onto a database port that is not there; `fix config` is a
`rollout undo`.

Rehearsed four times on 2026-10-04 (rooms 172 to 175, archived). In the last one Beacon read only the
cluster and the database, built five widgets from them and concluded in 48 seconds: the renamed column
with its migration time, the 1054 errors from the old statement, checkout crash-looping, with a fast fix
(restore the column) and a durable one (ship the checkout that writes the new column). After
`fix schema`, the room's live widgets followed the recovery.

During the demo, do not run `lab.sh status` or other box commands: each is an SSM command in the
production account's CloudTrail. The room is scoped to the lab, so Beacon does not read CloudTrail, but an
unscoped room in the same organization would.

## A guest's own access

```sh
./lab.sh invite ziv     # ~/.landfall-lab/invites/ziv/: kubeconfig (read-only, namespace shop, 4 hours) and README.md (MySQL login)
./lab.sh revoke ziv
```

Send the folder privately (the call's chat or a Landfall message, never email). A guest's agent can
then run `kubectl` and read the database directly, next to what Landfall's agents bring into the room.

## After

```sh
./lab.sh down
```

Archive rehearsal rooms rather than resolving them, so the Company second brain does not learn from
them: `./lab.sh archive <incident-id>`.

## Known limits

- **Bedrock's request quota.** Production Beacon runs Claude Haiku 4.5 on Bedrock, and this account is held
  at 10 requests a minute (the default is 10,000). One investigation makes more calls than that. Beacon now
  waits throttling out, so a run finishes, more slowly. Raising the quota needs a support case in the AWS
  console (Service Quotas, Bedrock, "Cross-region model inference requests per minute for Anthropic Claude
  Haiku 4.5").
- **The Free plan.** The plan's `t4g.xlarge` is refused on the account's Free plan; `m7i-flex.large`
  (2 vCPU, 8 GiB) is the largest allowed and is enough for one demo.
- **No AWS-side signals.** MiniStack emulates the RDS and EKS APIs but emits no CloudWatch metrics, RDS
  events or logs; the room's database and cluster evidence comes from the Landfall agents.

## Observability: MiniStack to Grafana, and the alert that opens the room

**To run it: `INCIDENT-RUNBOOK.md`** (preflight, `./lab.sh incident`, what the room looks like, cleanup).

The shop publishes CloudWatch metrics and logs into MiniStack, and break and fix leave CloudTrail events. On the
box, `observe` (run by `up`) starts a bridge and an OpenTelemetry collector that push them over the VPC peering to
Loki and Prometheus on the observability instance in the production VPC. Grafana there (a private address, reached
by SSM port-forward) has the `Lab` folder: the dashboard and the rule `LabCheckoutErrorRateHigh`. Plan, findings
and the checks: `specs/20261010-lab-observability/plan.md`. A local rehearsal of the whole path:
`box/observability/compose.local.yaml` (`docker compose -f compose.local.yaml --profile local up -d`).

```sh
./lab.sh up 4
./lab.sh watch 15 &      # waits for the room the alert opens, scopes it to the lab, adds both agents, starts Beacon
./lab.sh break schema    # about three minutes later the room opens
./lab.sh fix schema; ./lab.sh reset
node landfall.mjs health loki   # and prometheus: is the organization's connection reaching the stack
```

