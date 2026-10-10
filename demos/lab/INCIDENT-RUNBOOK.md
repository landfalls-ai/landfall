# Run the lab incident (a copy-and-run sheet)

One incident, start to finish: a bad migration breaks checkout, Grafana fires on the CloudWatch error rate,
Landfall opens the room by itself, and Beacon investigates through the lab's Prometheus (metrics) and Loki (logs),
the Kubernetes agent and the MySQL agent, building widgets for what it finds. Plan, findings and checks:
`specs/20261010-lab-observability/plan.md`.

All commands run from `demos/lab`. The Landfall CLI login must be fresh (`landfall login`).

## What the audience sees

| | |
|---|---|
| **Incidents tab** | a new row, `LabCheckoutErrorRateHigh`, source Alertmanager, service `checkout-api`. Nobody declared it. |
| **Canvas** | Beacon builds six widgets: investigation status, error rate (Prometheus chart), ready replicas (Kubernetes), error logs (Loki), MySQL error spike (MySQL), and the remediation. |
| **Chat** | findings, each with the source it came from, then a root-cause hypothesis with its confidence, then two suggested fixes. |
| **Scope chips** | `Cluster lab`, `MySQL shop-db`, `Loki lab logs`, `Prometheus lab metrics`: Beacon reads these four and nothing else. |

![The Incidents tab with the alert's room at the top](../../specs/20261010-lab-observability/screenshots/01-incidents-tab-alert-room.jpg)

![The room: Prometheus chart, Kubernetes stat, Loki error logs and the MySQL table, with Beacon's findings in the chat](../../specs/20261010-lab-observability/screenshots/02-room-canvas-prometheus-loki-widgets.jpg)

![The root-cause hypothesis at 95% with the fast and durable fixes, and Beacon's agent activity](../../specs/20261010-lab-observability/screenshots/03-room-hypothesis-and-suggestions.jpg)

(Captured from room Landfall 178 on 2026-10-10: the incident run once end to end, about 3 minutes from the break
to the room opening, about 2 and a half more for Beacon to conclude.)

## 1. An hour before

```sh
./lab.sh up 6          # starts the instance, MiniStack, the cluster, the shop, both agents and the telemetry pipeline (about 4 minutes after a stop)
./lab.sh preflight     # instance and keep-until, shop pods, both agents "connected", Loki and Prometheus "connected", open rooms
```

`preflight` must show both agents `connected`, `Loki reachable` and `Prometheus reachable`, and no open
`LabCheckoutErrorRateHigh` room. If one is open, archive it (below), then reset the shop and wait 4 minutes for the
alert to clear: Grafana only notifies when an alert goes from clear to firing.

```sh
./lab.sh reset                                    # shop back to its starting schema
node landfall.mjs open-rooms                      # lists open rooms with ids
node landfall.mjs archive <incident-id>           # archive a leftover rehearsal room
```

Archive rehearsal rooms rather than resolving them: a resolved room is something the company second brain learns from.

**During the presentation do not run `lab.sh status` or `lab.sh box ...`.** Each is an SSM command in the production
account's CloudTrail.

## 2. Start the incident

```sh
./lab.sh incident schema     # the bad migration (default)
```

It breaks the shop, waits for the room, scopes it to the lab, adds both agents, starts Beacon and prints the link.
Run it a few minutes before you want the room on screen: Grafana needs about 3 minutes to fire, which is a good moment
to show the Grafana dashboard (Lab folder) and the shop logs and CloudTrail events arriving.

| Command | What breaks |
|---|---|
| `./lab.sh incident schema` | Flyway V3 renames `orders.total_cents` to `amount_minor` ahead of the code change. Checkout crash-loops, every order fails. |
| `./lab.sh incident config` | catalog is rolled onto a database port that is not there. |
| `./lab.sh incident both` | both at once, for a harder two-cause incident. **Not rehearsed yet:** run it once before using it. |

If you need the room immediately, `./lab.sh alert` opens a scoped room by hand and starts Beacon. It skips the
Grafana-to-Landfall part.

## 3. Two agents resolving it

- **In the room already:** Beacon, the Kubernetes agent (`lab`) and the MySQL agent (`shop-db`). They are added by
  `lab.sh incident`.
- **Your own coding agents:** in the room, open **Share** and choose **Share with agent** (the menu also has Share
  and Connect an assistant). It gives a command or link to paste into each agent's session: a Claude Code session with
  the Landfall CLI, or any agent with the Landfall connector. The agent joins the room, reads the brief and sees what
  Beacon already posted. Do this once before the demo (it mints an invite for that room, so it can only be done
  after the room exists); this sheet has not exercised it.

![The room's Share menu](../../specs/20261010-lab-observability/screenshots/04-share-menu-share-with-agent.jpg)

- **Resolving it:** Landfall suggests, a person applies. The suggestion says "Revert Flyway migration v3" (fast) or
  update checkout to the new column (durable). Apply it outside Landfall, then record it in the room:

```sh
./lab.sh fix schema          # checkout 1.5.0, which writes amount_minor
./lab.sh fix both            # when both scenarios were broken
```

Then **Record as applied** on the suggestion, and watch the error-rate chart fall.

### Before you press Resolve: admit what Beacon found

Beacon's findings and hypothesis do not enter the room's shared context on their own: an agent alone cannot admit a
claim. Open the **Context** tab. It reads "0 in context, 1 waiting" until a human **admits** the root-cause finding
(the "review" link in the chat, or an organization admin's direct admit with a reason) or a second participant
corroborates it (your own second agent is the natural corroborator).

If you resolve first, two things follow (seen on room Landfall 178, 2026-10-10): the post-mortem draft opens with "No
root cause was established" and its Learning review says "Nothing was admitted in this room, so there was nothing to
learn from", and **the company second brain gets nothing from the incident**. Admit first, then **Resolve**.

### After you Resolve

- The **Postmortem** tab has a draft from the moment the room closes.
- Every human who acted in the room gets the "resolved" email (subject `<room> resolved after <duration>`, for example
  `Landfall 178 resolved after 9m`) at their account address. Production sends it through Google SMTP as
  `jhonny@landfalls.ai`, so look in that mailbox and its Sent folder.
- The learning pass writes to the **Company second brain** a few minutes later; check **Company second brain** or the
  connector's `brain_recent_changes`.

## 4. After

```sh
./lab.sh reset
node landfall.mjs archive <incident-id>     # or Resolve in the room if you want the second brain to learn from it
./lab.sh down                               # stop the instance (the stale-lab stopper does it anyway)
```

## If something is off

| Symptom | Likely cause and fix |
|---|---|
| No room 5 minutes after the break | the alert was already firing (a previous break not reset): `reset`, wait 4 minutes, break again. `node landfall.mjs open-rooms` shows leftovers. |
| A new alert attached to an old room | an old room is still open, not archived or resolved. Archive it. |
| Beacon builds no logs widget | check `node landfall.mjs health loki`; Loki must say `connected`. |
| `up` reports the observability pipeline did not start | the SSM parameter `/landfall-lab/observability/private-ip` is missing; apply `deploy/aws/envs/demo-lab`. |
| Beacon is slow or pauses | production Beacon runs on Bedrock Haiku held to 10 requests a minute; it retries. About 2 and a half minutes is normal. |
| MySQL widget shows `ER_ACCOUNT_HAS_BEEN_LOCKED` rows | internet scanners hitting the lab's public MySQL port with the locked root and admin logins. It is background noise; Beacon ranked the schema change above it. |

## Look at it yourself

```sh
aws ssm start-session --target i-0e80cdb09747b0986 --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["10.0.1.60"],"portNumber":["3000"],"localPortNumber":["3300"]}'
# then http://localhost:3300 (user admin, password in SSM /landfall-obs/dev/GRAFANA_ADMIN_PASSWORD), folder Lab
```
