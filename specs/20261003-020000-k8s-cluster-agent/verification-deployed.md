# Both agents, verified on production (2026-10-04)

The Kubernetes agent and the MySQL agent against the deployed product (`app.landfalls.ai`,
`api.landfalls.ai`), after PRs #2328, #2329 and #2330 merged to `dev` and auto-deployed. The org
is `landfall`; the room is Landfall 171, titled as an e2e test and archived afterwards (archived,
not resolved, so the company second brain does not learn from it). The MySQL side is recorded here
too, since one run covered both; `specs/20261003-030000-mysql-signals/verification-deployed.md`
points here.

## Setup

- Kubernetes: MiniStack's emulated EKS (k3s v1.31.4) on this Mac, Helm release
  `landfall-agent-prod`, dialing out to `api.landfalls.ai`. Nothing in the cluster is reachable
  from outside, which is the point.
- MySQL: MySQL 8.4 in Docker with the published `landfall` user, the agent as the Docker
  container `landfall-mysql-agent-prod`. The test schema had a Flyway V3 and a V4 that added
  `orders.gift_note` and changed the `created_at` index, plus an app that kept failing against it.
- The production Caddyfile gained the `/agents/*` route through a targeted apply of the
  `caddyfile` SSM parameter (version 17), then on the box: back up, fetch, `caddy validate`,
  restart Caddy alone. The live parameter was compared with the old and new templates first; the
  only difference was the new route.

## What was checked

| Check | Result |
| --- | --- |
| Both agents register and read Connected; the MySQL pane shows the database's own state | Pass |
| Reads for an incident that does not involve the agent | Refused, both |
| A person adds each agent to the room; the catalog lists both | Pass |
| All seven Kubernetes reads | Answered in 0.8 to 1.4 s through the public edge |
| All eight MySQL reads | Answered in 0.6 to 1.0 s |
| `mysql.schema_changes` | Showed `gift_note` and the index change, plus Flyway V3 and V4 with their times |
| Beacon (Claude, on production) investigating with both agents involved | Concluded in 48 s, three widgets rendered, one a MySQL error-spikes chart refreshing every 15 s through the agent's queue |
| `helm uninstall` | Uninstalled after 15 s |
| `docker stop` on the MySQL agent | Unreachable after 92 s |
| Removing the connections refuses the tokens | Kubernetes 401. **MySQL 200: a bug, fixed in #2332** (below) |

Beacon's hypothesis blamed the V4 migration. The test data supported that reading but did not
make it true; it is model reasoning over a staged scenario, not a defect.

## Found and fixed

1. **Heartbeat 400 on a long reason.** A target reason over 200 characters (a MySQL driver
   error) failed the heartbeat's schema, so the MySQL agent read Unreachable while it was
   healthy. Server: reasons are cut to 200 characters instead of refused (#2331, deployed, a
   239-character reason now answers 200). Agent: the kit trims reasons before sending and
   warns when a heartbeat is refused (kit `9e06fc5`, both agents moved to it).
2. **A removed MySQL connection kept a live token.** Removal revoked agent tokens for the
   `kubernetes` integration only. The production token was revoked by hand at once (re-add the
   connection, revoke its token, remove it). The code fix is #2332: removal revokes for every
   agent integration, with an integration test per kind that fails on the old code.

## Cleanup

Incident archived; both connections removed; both tokens refused; the test container, its volume
and the `landfall-prod-e2e` namespace deleted; local token files deleted.

## Screenshots

`screenshots/prod-p1` to `prod-p4`: the Kubernetes pane Connected, the room with Beacon's
widgets and the MySQL chart, the MySQL pane, and the MySQL agent Unreachable after it stopped.

## Still open

- Chart y-axis on the MySQL error chart labels the unit instead of numbers.
- Agent images and charts are not published to `ghcr.io`, so the printed install commands do
  not pull yet (this run used locally built images).
- No room control to add a cluster or database (this run used the API); offers and matching
  (milestone 2) and triggering are not built.
