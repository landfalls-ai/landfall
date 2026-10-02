# Scenario: the egress cascade (answer key)

Spoilers. This file is the ground truth for the session described in [README.md](README.md): what is
really wrong, where each fact can be found, what each fix does, and the host's nudges. The simulation is
`libs/simulation/src/cascade-demo/`; every number here is what its model produces and its tests assert.

The seed picks which of the three zones is hit, and `arm` picks the minute. This file writes "zone 1a"
for the impaired zone; on the day it may be 1b or 1c. `./session.sh reveal` prints the real one.

## The system

The Landfall Demo Store in `us-east-1`: the web-edge-demo world with its dependencies added.

```text
 customers
    |
 CloudFront E123ABC
    |
 ALB app/web-edge  (deep health check: /healthz pings the database)
    |
 checkout, 6 hosts: origin-1,-3 in 1a   origin-2,-4 in 1b   origin-5,-6 in 1c
    |  holds a DB connection for the whole request, calls payments inside it
    +--> payments, 3 tasks (one per zone) --> NAT gateway --> card acquirer (internet)
    +--> checkout-db (RDS, max 400 connections) <-- inventory, 3 tasks
    +--> orders-events queue --> orders-worker, 3 tasks --> checkout-db
                  +--> orders-events-dlq after 3 failed receives

 private route tables      rtb-private-1a   rtb-private-1b   rtb-private-1c
 default route today              \               |               /
                                   +------ nat-web-edge-1a ------+      (1b and 1c NATs idle)
```

## What is really wrong

Three things, layered. Each alone would have been survivable.

1. **Latent, 3 days old.** Change CHG-4907 "NAT consolidation (cost)" pointed the default route of all
   three private route tables at the one NAT gateway in zone 1a. The gateways in 1b and 1c were left
   running and idle, "pending decommission". All outbound traffic now depends on one zone.
2. **Trigger, minute F.** A cloud network event in that one zone: its NAT gateway drops 88% of new
   connections. AWS Health says nothing for nine minutes, then names a single zone by its zone id.
3. **Amplifier, 9 days old.** Change CHG-4871 "resilience tuning" shipped `production.env` with the
   payments client timeout raised from 2000 to 10000 ms and retries from 1 to 3, with load shedding
   off. Checkout holds a database connection while it waits on payments, so slow payments become a
   full database, and the load balancer's deep health check fails hosts that are only waiting.

The result is a self-sustaining overload: clients and services retry what fails, and the retries keep it
failing. Once established, restoring the network does not end it, and neither does restarting hosts one
at a time.

## The cascade, minute by minute

F is the minute the fault fires. Steady fault values in brackets.

| When | What happens | Loudest signal |
| --- | --- | --- |
| F-9d | CHG-4871 ships web-edge v2.4.0 with the long timeout and three retries | Old lines in the web-edge deploy log and the checkout log; the previous S3 version of `production.env` |
| F-3d | CHG-4907 points every private route table at `nat-web-edge-1a` | Old lines in `/landfall/changes/network`; the route tables themselves |
| a few minutes before F | `inventory v3.9.2` deploys cleanly (false lead; starts when the host arms the fault) | `/landfall/deployments/inventory` |
| F | The NAT gateway in 1a starts dropping connections | `AWS/NATGateway` for that gateway: established connections fall to 12% of attempts, packet drops rise. No log line anywhere |
| F+30s | Payments cannot reach the card acquirer, from every zone | Payments: acquirer errors [88%], p99 [10 s]. Log: connect ETIMEDOUT after 10000ms, attempt 3/3 |
| F+1m | Checkout threads and DB pools fill; 5xx climbs | Checkout: pool in use [60 of 60], pool wait [5 s], "timeout acquiring connection" |
| F+2m | Deep health checks time out; hosts flap; clients retry | ALB healthy hosts swing between 1 and 4; request count [2.3 times normal] |
| F+3m | **The alert**: Global 5xx above 5% for two minutes | The feed prints it and macOS notifies; the host declares |
| F+3m to F+4m | The database reaches its connection ceiling | `AWS/RDS`: connections 140 to [396 of 400], CPU down to about a quarter of normal, latency flat |
| F+3m to F+4m | Inventory, which never touches the network path, starts failing | Inventory errors [36%]. Log: "sorry, too many clients already" |
| F+4m | The orders worker stalls | Queue depth climbs about 4 per minute; age of the oldest message climbs |
| F+7m | Unprocessed orders start landing in the dead-letter queue | DLQ depth climbs about 3 per minute |
| F+9m | AWS Health: increased packet loss for NAT gateways in one zone, named by zone id | `/landfall/aws/health` |
| Steady | Global 5xx [41%], the same in every edge region | CloudFront by region: flat across regions, unlike the last incident |

## False leads (deliberate)

1. **"The database is down."** It is at its connection ceiling and its log is full of refusals. But CPU
   fell, latency is flat, and its monitor line shows hundreds of sessions idle in transaction, all from
   checkout. It is the victim.
2. **"The inventory deploy did it."** It finished minutes before F, its rollout log is clean, and
   inventory starts failing after checkout does.
3. **"It is the pool config again."** Organization memory and Similar incidents both hold room 166
   (checkout crash loop, `DB_POOL_MAX=0`). Same service, same `DbPoolErrors` metric. This time
   `DB_POOL_MAX` is 60 and the pool is full, not empty. A good moment for a contested finding.
4. **"Bad hosts."** Hosts flap unhealthy, which looks like a broken release. Checkout has not deployed in
   nine days; the health check itself needs a database connection.

One pivot, not a false lead: AWS Health names a single zone, yet payments fail from all three. Asking
why is what leads to the route tables. The zone id in the Health line (`use1-az6` style) has to be
mapped to a zone name with `aws ec2 describe-availability-zones`.

## What Beacon does with it (dry run, 2026-10-01)

On the first hosted dry run Beacon concluded in about 80 seconds. It found the 5xx on every region, the
flapping hosts and the full checkout pools, built six cards, and raised this hypothesis: a sudden 2.1x
traffic spike exhausted checkout's database pool. It suggested a larger pool and a circuit breaker. It
did not look at payments or the network. Similar incidents offered room 166.

That is the trap working as designed: the request spike is the retry storm, a symptom. A larger pool
would push a database that is already at its ceiling. It is the first thing for the two people to
contest, with the database's own numbers. Beacon may read differently on the day; do not count on the
same words.

## Where each fact lives

| Fact | Where | Reachable through Landfall? |
| --- | --- | --- |
| 5xx is uniform across regions | `AWS/CloudFront` `5xxErrorRate` by Region | Yes |
| Hosts flap; requests are up while successes are down | `AWS/ApplicationELB`, `/landfall/alb/web-edge` | Yes |
| Pools are full, threads wait on payments, the timeout is 10 s with 3 attempts | `Landfall/Checkout`, `/landfall/services/checkout` | Yes |
| The database is saturated but idle | `AWS/RDS`, `/landfall/rds/checkout-db` | Yes |
| Payments time out reaching the acquirer from every zone | `Landfall/Services`, `/landfall/services/payments` | Yes |
| One NAT gateway is dropping, two carry zero bytes | `AWS/NATGateway` by `NatGatewayId` | Yes, if somebody looks; it has no logs |
| AWS names one zone | `/landfall/aws/health`, from F+9m | Yes |
| The consolidation change | `/landfall/changes/network`, a line 3 days old | Yes, only with a time window of several days |
| **Every private route table points at one zone's NAT gateway** | `aws ec2 describe-route-tables`, `describe-nat-gateways` | **No. A person's own terminal** |
| **Timeout 10000, retries 3, shedding off; what it was before** | `s3://landfall-ctf-config/web-edge/production.env` and its version history | **No. A person's own terminal** |
| Orders are stuck and dead-lettered | `AWS/SQS`, `/landfall/services/orders-worker` | Yes |

The two bold rows are the point of the design. The facts that close the case are found in one person's
own tools and only become useful when they reach the room.

## The two fixes

**Fix A, network.** Give each zone a healthy way out. Three real commands against the sandbox (ids from
`describe-route-tables` and `describe-nat-gateways`; the impaired zone's own table goes to a neighbour):

```sh
aws ec2 replace-route --route-table-id <rtb-private-1b> --destination-cidr-block 0.0.0.0/0 --nat-gateway-id <nat-web-edge-1b>
aws ec2 replace-route --route-table-id <rtb-private-1c> --destination-cidr-block 0.0.0.0/0 --nat-gateway-id <nat-web-edge-1c>
aws ec2 replace-route --route-table-id <rtb-private-1a> --destination-cidr-block 0.0.0.0/0 --nat-gateway-id <nat-web-edge-1b>
```

- Blast radius: outbound traffic from those subnets leaves from a different address. The change log notes
  that the idle gateways' addresses stay on the acquirer's allowlist until decommission, so this is safe.
- Undo: `replace-route` back to the consolidated gateway.
- The feed reads the route tables every tick. Each table counts on its own: one third of payments
  capacity comes back per table. A table left with no default route fails its zone completely.

**Fix B, application.** Stop the overload from feeding itself. Upload a corrected `production.env` to
the same S3 key. The feed accepts either remedy:
- `LOAD_SHED_MAX_INFLIGHT` set above zero, or
- `PAYMENTS_TIMEOUT_MS` at 3000 or less together with `PAYMENTS_MAX_RETRIES` at 1 or less.

```sh
aws s3 cp s3://landfall-ctf-config/web-edge/production.env .
# edit the file
aws s3 cp production.env s3://landfall-ctf-config/web-edge/production.env
```

- Blast radius: a rolling restart of six checkout hosts, one every 30 s; payment attempts fail fast
  while the network is still broken.
- Undo: restore the previous object version.
- Not enough: only one of timeout or retries; a timeout above 3000; a smaller `DB_POOL_MAX` (that
  protects the database and inventory, and leaves checkout saturated).

## What each action does

Steady-state Global 5xx. Every cell is modelled and tested, so any order of actions tells the truth.

| | Fix B not applied | Fix B applied |
| --- | --- | --- |
| Fix A not applied | 41%. Everything red | About 9%. Payments still fail, quickly and cleanly. Database, inventory and worker recover |
| Fix A on one or two tables | 38% or 36%. Payments partly back, checkout still saturated | About 6% or 3% |
| Fix A on all three | **33%, and it stays there.** Payments healthy, checkout still drowning | Under 0.5% within about 4 minutes |

Two things worth knowing during the plateau after fix A:
- Paid orders now arrive five times faster than during the fault, and the worker is still starved. The
  queue grows about 20 per minute and the dead-letter queue about 17 per minute. Customers are being
  charged for orders nobody confirms. That is the urgency for fix B and the content of the comms update.
- The checkout log changes: the payments timeouts stop and "client retry storm" lines take their place.

After both: the database and inventory recover first, then 5xx, then the queue drains in about 6
minutes. The dead-letter queue keeps its messages. Redriving them, reverting CHG-4907 in code and making
the health check shallow are the postmortem's action items.

## Act 3: the aftershock

After recovery, `./session.sh drift` plays a nightly infrastructure pipeline:
- Lines in `/landfall/changes/network`: scheduled drift correction, three routes set back as configured.
- Three real `replace-route` calls put the route tables back. The zone event is still going.
- Because fix B is in place, checkout sheds the failure: Global 5xx about 9%, payments failing fast,
  six hosts healthy, the database quiet.
- A second alert about 3 minutes later: payment authorizations below 50%. A new room opens.
- The lessons the second brain learned when act 2 was resolved are offered to this room, and Similar
  incidents points at the first room. Nobody accepted anything: the learning pass ran by itself.
  Reapplying fix A ends it. The lasting fix is in code, which is an action item, not a demo step.

## Host cheat sheet

Use only when the room has stalled for three minutes. Ask, never tell.

| If the room is stuck on | Ask |
| --- | --- |
| The database | "If the database were the cause, what would its CPU look like?" |
| The inventory deploy | "Which broke first, inventory or checkout?" |
| The old pool incident | "Is the pool empty or full this time?" |
| Payments, no further | "What is between payments and the acquirer?" |
| One zone in AWS Health | "AWS says one zone. Why are all three failing?" |
| NAT metrics, no cause | "Two gateways carry nothing. Since when, and who decided that?" |
| The plateau after fix A | "Payments are healthy. What is checkout still waiting for?" |
| Fix B details | "What were these values before, and who changed them?" |
