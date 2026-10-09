# Runbook: web-edge and checkout

Service: the Landfall Demo Store's storefront and checkout, behind CloudFront distribution E123ABC.
Owners: checkout team. Pager: web-edge primary. AWS account: the `web-edge` connection, us-east-1.

## The system in one minute

- **Edge.** CloudFront E123ABC, then the load balancer `app/web-edge`, target group `web-edge-origin`.
- **Checkout.** Six hosts, `web-edge-origin-1` to `-6`, two in each of us-east-1a, 1b and 1c. Checkout
  calls payments, inventory and the database, and puts each paid order on a queue.
- **Payments.** Three tasks, one per zone. Payments is the only service that talks to the outside
  world: it calls the card acquirer over the internet.
- **Inventory.** Three tasks. Shares the checkout database.
- **Orders.** The `orders-events` queue, the `orders-worker` that confirms orders, and
  `orders-events-dlq` for messages that fail three times.
- **Database.** `checkout-db` (RDS PostgreSQL), 400 connections at most. Checkout, inventory and the
  orders worker all use it.
- **Network.** One VPC, a private subnet and a private route table per zone, and NAT gateways for
  outbound traffic.
- **Config.** Checkout reads `s3://landfall-ctf-config/web-edge/production.env` at start. The bucket is
  versioned. A changed file is rolled out host by host.

## Where to look

| Question | Metrics | Logs |
| --- | --- | --- |
| How bad, and where | `AWS/CloudFront` `5xxErrorRate` (Global and per region) | `/landfall/cloudfront/E123ABC` |
| Are the hosts healthy | `AWS/ApplicationELB` `HealthyHostCount`, `RequestCount`, `TargetResponseTime` | `/landfall/alb/web-edge` |
| What is checkout doing | `Landfall/Checkout` (pool use and wait per host, threads, payments call time) | `/landfall/services/checkout` |
| Payments | `Landfall/Services`, `Service=payments` | `/landfall/services/payments` |
| Inventory, orders worker | `Landfall/Services`, `Service=inventory` or `orders-worker` | `/landfall/services/inventory`, `/landfall/services/orders-worker` |
| The database | `AWS/RDS`, `DBInstanceIdentifier=checkout-db` | `/landfall/rds/checkout-db` |
| The queue | `AWS/SQS`, `QueueName=orders-events` and `orders-events-dlq` | |
| Outbound network | `AWS/NATGateway`, by `NatGatewayId` | NAT gateways do not log |
| What changed | | `/landfall/deployments/web-edge`, `/landfall/deployments/inventory`, `/landfall/changes/network` |
| Is it AWS | | `/landfall/aws/health` |

Not visible in Landfall, use your own AWS CLI: VPC resources (`aws ec2 describe-route-tables`,
`describe-nat-gateways`, `describe-availability-zones`) and the config file and its versions
(`aws s3 cp`, `aws s3api list-object-versions`). Share what you find to the room.

## First five minutes

1. Size it: 5xx on E123ABC, Global and per region. One region first usually means one cell; every
   region at once means something shared.
2. Find what broke first. The loudest log is rarely the first failure. Put the services' error rates on
   one time axis.
3. What changed: deploys and infrastructure changes. Look further back than the last hour.

## Notes from previous incidents

- An error at the database is not always a database problem. Compare connections with CPU and latency.
- A host that fails its health check is not always a broken host. `/healthz` checks the database.
- AWS Health names zones by zone id, which differs per account. Map it before you conclude anything.

## Changing things

- Landfall suggests; a person applies. Record what you applied and when.
- Prefer the smallest reversible change. State the blast radius and the undo before you run it.
- A route change takes effect in seconds. A config change rolls across the six hosts in about 3 minutes.

## Before calling it fixed

- 5xx under 0.5% in every region, six of six targets healthy, database connections back near 140.
- Payment authorizations above 98%.
- `orders-events` draining, and a count of what is in `orders-events-dlq`: those are customers who paid.

## Stakeholder update

Impact (who, how much, since when), cause in one sentence once established, what was done, what is still
at risk, next update time.
