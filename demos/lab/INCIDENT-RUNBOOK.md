# Run the lab incident: the demo instructions

One incident, start to finish. The lab's shop breaks, Grafana fires on a CloudWatch metric, Landfall opens a room by
itself, and Beacon investigates through the lab's Prometheus (metrics) and Loki (logs), the Kubernetes agent and the
MySQL agent, building widgets for what it finds. Then two more responders on real clients join the same room (a Claude
Code terminal with the Landfall mod, and the Claude desktop app) to show widgets and context crossing platforms.

Plan, findings and the checks behind this sheet: `specs/20261010-lab-observability/plan.md`. All commands run from
`demos/lab` unless they say otherwise. The Landfall CLI login must be fresh (`landfall login`).

## What the audience sees

| | |
|---|---|
| **Incidents tab** | a new row, `LabCheckoutErrorRateHigh`, source Alertmanager, service `checkout-api`. Nobody declared it. |
| **Canvas** | Beacon builds six or seven widgets: investigation status, error rate (Prometheus chart), ready replicas (Kubernetes), error logs or a MySQL error table, transaction volume, and the remediation. |
| **Chat** | findings, each with the source it came from, a root-cause hypothesis with its confidence, and two suggested fixes. |
| **Scope chips** | `Cluster lab`, `MySQL shop-db`, `Loki lab logs`, `Prometheus lab metrics`: Beacon reads these four and nothing else. |

![The Incidents tab with the alert's room at the top](../../specs/20261010-lab-observability/screenshots/01-incidents-tab-alert-room.jpg)

![The room: Prometheus chart, Kubernetes stat, Loki error logs and the MySQL table, with Beacon's findings in the chat](../../specs/20261010-lab-observability/screenshots/02-room-canvas-prometheus-loki-widgets.jpg)

![The root-cause hypothesis at 95% with the fast and durable fixes, and Beacon's agent activity](../../specs/20261010-lab-observability/screenshots/03-room-hypothesis-and-suggestions.jpg)

(Room Landfall 178, 2026-10-10: about 3 minutes from the break to the room opening, about 2 and a half more for Beacon
to conclude.)

## 1. An hour before

```sh
./lab.sh up 6          # starts the instance, MiniStack, the cluster, the shop, both agents and the telemetry pipeline (about 4 minutes after a stop)
./lab.sh preflight     # instance and keep-until, shop pods, both agents "connected", Loki and Prometheus "connected", open rooms
```

`preflight` must show both agents `connected`, `Loki reachable` and `Prometheus reachable`, and no open
`LabCheckoutErrorRateHigh` room. If one is open, archive it, reset the shop and wait 4 minutes for the alert to clear:
Grafana only notifies when an alert goes from clear to firing, and a new alert attaches to a room that is still open.

```sh
./lab.sh reset                                    # shop back to its starting schema, connection cap lifted
node landfall.mjs open-rooms                      # lists open rooms with ids
node landfall.mjs archive <incident-id>           # archive a leftover rehearsal room
```

Archive rehearsal rooms rather than resolving them: a resolved room is something the company second brain learns from.
`open-rooms` may also show **`DatasourceNoData`**: a Grafana rule on core-api's own logs reporting no data. It is
unrelated to the lab; archive it if it is in the way.

**During the presentation do not run `lab.sh status` or `lab.sh box ...`.** Each is an SSM command in the production
account's CloudTrail.

## 2. Start the incident

```sh
./lab.sh incident schema       # the bad migration (default)
./lab.sh incident connlimit    # the harder one, below
```

It breaks the shop, waits for the room, scopes it to the lab, adds the Kubernetes and MySQL agents, starts Beacon and
prints the link. Run it a few minutes before you want the room on screen: Grafana needs about 3 minutes to fire, which
is a good moment to show the Grafana dashboard (folder Lab) and the shop logs and CloudTrail events arriving.

| Command | What breaks | How hard to find |
|---|---|---|
| `incident schema` | Flyway V3 renames `orders.total_cents` to `amount_minor` ahead of the code change. Checkout crash-loops, every order fails. | Easy: the logs and the Flyway history say it. |
| `incident config` | catalog is rolled onto a database port that is not there. | Easy. |
| `incident connlimit` | the shop's database user is capped at **1 connection** (an SSM parameter change by `release-pipeline` in CloudTrail, then the sessions are killed and a routine redeploy runs). Every pod flaps at 0/1, errors go to 100%. | **Hard:** no bad image and the schema is fine; the logs say "schema check failed" and the real error is MySQL `1226 ER_USER_LIMIT_REACHED`. The only breadcrumb is the CloudTrail event. |
| `incident both` | schema and config at once. | **Not rehearsed:** run it once before using it. |

If you need the room immediately, `./lab.sh alert` opens a scoped room by hand and starts Beacon (it skips the
Grafana-to-Landfall part).

Fixes (a person applies them outside Landfall, then records them in the room): `./lab.sh fix schema|config|connlimit|both`.

## 3. Two more responders on real clients

The point: widgets and context are shared across platforms. Run this once the room is open and Beacon has concluded.
Both seats act as you, so what their agents post counts as your vote. There is no second human, so alice and bob can
corroborate nothing on their own.

![The web room with alice's agent's findings and Beacon's widgets](../../specs/20261010-lab-observability/screenshots/07-web-room-179-alice-findings-and-beacon-widgets.jpg)

### Seat prep (once per room)

```sh
INC=<incident id>                                 # from `node landfall.mjs open-rooms`
node seats.mjs prepare $INC                       # mints one share link per seat, lays both seats out under ~/lf-live
```

### alice: Claude Code in a terminal, with the Landfall mod

Each seat signs in **on its own**, once. Never copy a login between profiles: a refresh token is used once and
replaced, so a copy signs the original out (this signed out the real CLI during the first run).

```sh
XDG_CONFIG_HOME=$HOME/lf-live/alice-seat/machine/config landfall login     # once; follow the browser prompt
node seats.mjs start-alice                        # tmux session lf-alice: trusts the scratch folder, hands it the room link, it joins
tmux attach -t lf-alice                           # watch or type (detach: ctrl-b d)
```

In alice's session: `/landfall` opens the console (the same panel the desktop shows), `/landfall wall` opens the Wall
tab, `d` moves between the shared wall and "mine" (her dashboard). The band under the prompt shows the room and any
vote waiting on you (keys 5 corroborate, 6 contest, 7 read the evidence).

### bob: the Claude desktop app

1. Open the Claude desktop app, Code tab, new session in `~/lf-live/bob-seat/workspace` (trust the folder; approve the
   `landfall` MCP server if it asks).
2. Send the room link as the first message (`cat ~/lf-live/bob-seat/link.txt`), then wait for it to join.
3. The console is the side pane. If the session is not in the lab room, open **Incidents**, pick the room and press Join.

`/landfall` shows no menu entry or hint in the desktop and says "isn't a command here" (see the gotchas); the pane still
opens when you press Enter. It is not a driveable seat for me without macOS permissions (see the gotchas).

### What to run, and what to check

Paste into each agent in turn, then check from the server (below) and the other platform:

1. alice: `Use the room's Loki to find the CloudTrail events about the shop MySQL user's connection limit (PutParameter events on /shop/db/max-user-connections). Tell me every value and when, which is current, compare with what the diagnosis agent claimed, and share a finding that starts with ALICE-FINDING.` (the connlimit incident; for the schema one, ask about `/shop/release/schema-version`).
2. alice: `Read the checkout error rate from the room's Prometheus for the last hour and put it on the room's canvas as a chart titled ALICE-CHART checkout error rate.`
3. bob: `What has the room found so far? Tell me what ALICE-FINDING concluded, then share a finding starting with BOB-FINDING that names which finding you read and what it says.`
4. bob: `Search the room's Loki for the checkout error logs from the last 30 minutes and put them on the room's canvas as a logs widget titled BOB-LOGS.`
5. alice: `What did bob's agent post to the room?` (context crossing the other way).

Check each from the server. A person's agents post as that person, so look at who and which instance:

```sh
node landfall.mjs health loki      # refreshes the session; then list the room's timeline
node -e "
const fs=require('fs'),os=require('os');const c=JSON.parse(fs.readFileSync(os.homedir()+'/.config/landfall/credentials.json','utf8'));
fetch(c.instance.api+'/o/'+c.org_slug+'/incidents/'+process.argv[1]+'/events',{headers:{authorization:'Bearer '+c.access_token}}).then(r=>r.json()).then(ev=>{
 for(const e of ev) if(/^edge\.|claim\./.test(e.type)) console.log(e.seq,e.type,(e.payload.edgeAgentLabel||''),JSON.stringify(e.payload).slice(0,160))})" $INC
```

Expected: `edge.participant.joined` with `alice-claude-code` and `bob-claude-desktop`; `edge.finding` plus `claim.staged` for
each ALICE and BOB finding; an `edge.widget` for each chart or logs widget. An agent's widget lands on **its person's
dashboard**, not the shared wall (a human pins it to the wall in the web room).

![alice's console: her dashboard holds the chart her agent added](../../specs/20261010-lab-observability/screenshots/05-cli-seat-console-wall-alice-dashboard.png)

![alice's session: the Loki history of the connection limit, the correction shared with the room, and the chart](../../specs/20261010-lab-observability/screenshots/06-cli-seat-session-finding-and-chart.png)

What the first run (room Landfall 179, `connlimit`, 2026-10-10) showed:

- Beacon's widgets reached alice's terminal Wall tab ("4 of 7 widgets", the rest in the web room).
- alice's agent found the history of the limit in Loki (0, 2, 0, 0, 2, 0, 0, 1) and shared a correction ("current value
  is 1, not 2") that appeared in the web room as "jhonny's alice-claude-code, via alice-claude-code".
- alice's agent added a chart: an `edge.widget` on her dashboard, visible in her console.
- **Not yet shown:** bob joining from the desktop, the desktop seeing Beacon's widgets and alice's finding, and alice
  seeing bob's. Everything in this section after the alice steps is untested end to end.

## 4. Resolve it properly

Landfall suggests, a person applies. Apply the fix outside Landfall (`./lab.sh fix ...`), then in the room press
**Record as applied** on the suggestion, and watch the error-rate chart fall.

### Before you press Resolve: admit what Beacon found

Beacon's findings and hypothesis do not enter the room's shared context on their own: an agent alone cannot admit a
claim. Open the **Context** tab. It reads "0 in context, 1 waiting" until a human **admits** the root-cause finding (the
"review" link in the chat, or an organization admin's direct admit with a reason), or enough participants corroborate it
(the claim says "positions 0 of 2, needs 2 more"). The mod's vote card does the same with key 5.

Read the claim before you corroborate it. In room Landfall 179 Beacon had the right cause and the wrong number (it said
the limit was 2; it was 1, from a stale event and statement history), which alice's agent caught.

If you resolve first (room Landfall 178): the post-mortem draft opens with "No root cause was established", its Learning
review says "Nothing was admitted in this room, so there was nothing to learn from", and **the company second brain gets
nothing**. Admit first, then **Resolve**.

### After you Resolve

- The **Postmortem** tab has a draft from the moment the room closes.
- Every human who acted in the room gets the "resolved" email (subject `<room> resolved after <duration>`, for example
  `Landfall 178 resolved after 9m`) at their account address. Production sends it through Google SMTP as
  `jhonny@landfalls.ai`, so look in that mailbox and its Sent folder. Whether it arrived is **not confirmed**: the
  mailer logs only failures and logged none.
- The learning pass writes to the **Company second brain** a few minutes later; check the Company second brain tab or
  the connector's `brain_recent_changes`.

## 5. After

```sh
./lab.sh fix <scenario>; ./lab.sh reset
node landfall.mjs archive <incident-id>     # or Resolve in the room if you want the second brain to learn from it
node seats.mjs stop                         # alice's tmux session; `node seats.mjs clean` also removes ~/lf-live
./lab.sh down                               # stop the instance (the stale-lab stopper does it anyway)
```

## Gotchas

| Symptom | Cause and fix |
|---|---|
| No room 5 minutes after the break | the alert was already firing (a previous break not reset): `reset`, wait 4 minutes, break again. `open-rooms` shows leftovers. |
| A new alert attached to an old room | an old room is still open, not archived or resolved. Archive it. |
| Beacon builds no logs widget | `node landfall.mjs health loki` must say `connected`; if a service logs its failure and exits at once the last line can be lost (fixed in shop 0.2.2). |
| An agent finds no CloudTrail events in Loki | CloudTrail events reach Loki by the bridge, which stamps them with the time they were bridged (events bridged late used to be skipped for good; fixed 2026-10-10). Ask for the last 3 hours of stream `service_name="cloudtrail"`; a 30 day search returns nothing useful. |
| `landfall` says the login expired, or the console says to sign in | a refresh token was used from two profiles. Sign in again (`landfall login`) and give each seat its own login; never copy `credentials.json`. |
| `tmux send-keys` answers "client is read-only" | a read-only client (`tmux attach -r`, as an asciinema recorder uses) is attached to some session and breaks every tmux command. Record with `tmux pipe-pane -t lf-alice -o 'cat >> file'` instead. |
| `/landfall` in the Claude desktop app shows no menu entry or hint and says "isn't a command here" | the desktop lists a plugin's commands from its files, not from what a mod registers at run time (the terminal does list it, with its hint). The pane still opens on Enter. The docs' workaround is to start the app with the mod's folder: `open -a Claude --env CLAUDE_CODE_PLUGIN_DIRS="$(ls -d ~/.claude/plugins/cache/landfall/landfall/*/ | sort -V | tail -1)"`. An experiment with a static command file (`~/lf-live/landfall-overlay`) is prepared and untested in the desktop. |
| I cannot film the screen or drive the desktop app | needs the Mac unlocked and the app running the session (iTerm2) allowed under Privacy & Security: Screen & System Audio Recording (film) and Accessibility (type and click). Granting Screen Recording restarts iTerm2 and so this Claude session (`claude --resume`). Until then run the desktop steps by hand and record with CleanShot or Cmd+Shift+5. |
| "Approaching weekly usage limit" | the seats and the experiments are real Claude sessions on your plan; keep rehearsals short. |
| Beacon is slow or pauses | production Beacon runs on Bedrock Haiku held to 10 requests a minute; it retries. About 2 and a half minutes is normal. |
| MySQL widget shows `ER_ACCOUNT_HAS_BEEN_LOCKED` rows | internet scanners hitting the lab's public MySQL port with the locked root and admin logins. Background noise; Beacon ranked the real cause above it. |
| Beacon quotes an old value | the lab's CloudTrail trail and MySQL statement history keep every rehearsal, and Loki keeps 24 hours of it. A stop and `up` may clear some of it (not verified); a fresh lab for the real demo is cleanest. |
| `up` reports the observability pipeline did not start | the SSM parameter `/landfall-lab/observability/private-ip` is missing; apply `deploy/aws/envs/demo-lab`. |

## Look at it yourself

```sh
aws ssm start-session --target i-0e80cdb09747b0986 --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["10.0.1.60"],"portNumber":["3000"],"localPortNumber":["3300"]}'
# then http://localhost:3300 (user admin, password in SSM /landfall-obs/dev/GRAFANA_ADMIN_PASSWORD), folder Lab
```
