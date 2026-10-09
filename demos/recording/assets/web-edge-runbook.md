# Runbook: web-edge 5xx at the CDN

Service: web-edge (checkout origin behind CloudFront distribution E123ABC)
Owners: checkout team. Pager: web-edge primary.

## First five minutes
1. Size it: 5xxErrorRate on E123ABC, Global and per region. One region first usually means a canary cell.
2. Origin health: HealthyHostCount on targetgroup/web-edge-origin. Fewer than 4 of 6 healthy is customer-visible.
3. What changed: deploy log for web-edge (/landfall/deployments/web-edge) and anything else that touched the
   distribution in the same window (static site deploys, invalidations).

## Edge or origin?
- Edge errors with detail=OriginConnectError point at the origin, even when the edge's own warning blames the
  network. Map the upstream IPs to hosts before deciding.
- An invalidation only drops the cache hit rate; it does not make the origin refuse connections.

## Origin crash loops after a deploy
- Read the checkout log (/landfall/services/checkout) for the first error after the deploy.
- Startup config lives in s3://landfall-ctf-config/web-edge/production.env. The bucket is versioned: compare
  with the previous version before rolling back.
- Prefer the smallest safe change: a config correction over a full rollback when the release itself is sound.

## Before calling it fixed
- Healthy targets back to 6 of 6, 5xx back under 0.5% in every region, including the canary region.
- Leave the rollout paused until the canary gate is checked.

## Stakeholder update
Impact (who, how much, since when), cause in one sentence once established, what was done, next update time.
