# Live session: two people investigate one cascading failure

A remote, hands-on session in the `landfall` organization on app.landfalls.ai. The host and a guest
responder investigate one realistic cascading failure together, each in their own browser and their own
terminal with their own coding agent. The incident runs on the hosted LocalStack sandbox, so both people
and the platform read the same live data from anywhere, and the fixes are real commands against it.

First run: Sunday 2026-10-04, Jhonny and Ziv.

| File | What it is |
| --- | --- |
| [GUEST-GUIDE.md](GUEST-GUIDE.md) | Send to the guest two days before. Setup in ten minutes, then how to start investigating. No spoilers |
| [SCENARIO.md](SCENARIO.md) | The answer key: what is really wrong, where each fact lives, the fixes, the host's nudges |
| [assets/web-edge-runbook.md](assets/web-edge-runbook.md) | The runbook the host pins to the room. Describes the system, gives nothing away |
| [session.sh](session.sh) | Every command the host runs |
| `libs/simulation/src/cascade-demo/` | The simulation (its README section has the full reference) |

Builds on `demos/recording/` (the recorded demo's process) and its `FIXES.md` (room bugs already known).

## What the session shows

The pitch is a shared context layer for live incidents. A cascade is the right test because no single
person or agent can hold all of it, and the first plausible explanation is wrong.

| Moment | What the guest sees | Why a cascade makes it land |
| --- | --- | --- |
| The room opens with Beacon's first read and a wall | Nobody starts from zero | Five services are red at once; the wall shows which went first |
| Each person's agent joins from a link and reads the brief | The agent already knows what the other person found | The guest never has to ask "what do we know so far" |
| Splitting the work with a mention and a reaction | Ownership is visible in the room | Network and application are separate investigations |
| A finding from one terminal reaches everyone | Private harness context becomes shared context | The route tables and the config file are only visible from a person's own AWS CLI |
| A wrong hypothesis is contested, a right one corroborated | The admission gate, a two-person vote | "The database is down" looks true and is wrong |
| A fix is suggested with blast radius and undo, applied by a person | Suggest only, never execute | Two different people apply two different fixes |
| The first fix does not bring recovery | The wall tells the truth live | The team has to keep investigating together |
| Comms draft, human approval | The one approval in the product | A partial recovery needs an honest stakeholder update |
| Resolve, postmortem, the second brain learns | The timeline is the record, and the organization learns from it with nobody filing anything | The postmortem has two causes and an action list, and each lesson quotes the finding it rests on |
| A second, smaller incident ten minutes later | The organization remembers | The same root cause is recognized in minutes |

Claim discipline from `pitch/`: shared context layer, pain channels first, never "replaces", suggest only.

## How both people connect

```text
 Host (home)                                   Guest (remote)
 browser  app.landfalls.ai  room              browser  app.landfalls.ai  room
 terminal agent + landfall CLI                 terminal agent + landfall CLI
 terminal aws CLI (sandbox profile)            terminal aws CLI (sandbox profile)
        \                 \                          /                 /
         \                 +---- api.landfalls.ai --+                 /
          \                      core-api, Beacon                    /
           \                           |                            /
            +---------- https://sandbox-dev.landfalls.ai ----------+
                 hosted LocalStack 4.9: S3, CloudWatch, Logs, EC2
                                       ^
                      session.sh live (the host's Mac, kept awake)
```

- The sandbox is public by design, with keys `test`/`test`. It holds only simulated data.
- The platform reads it through the organization's AWS connection `web-edge (us-east-1)`. With two AWS
  connections in the organization, every agent prompt should say "web-edge connection".
- Each person also reads it directly with their own AWS CLI. The two facts that close the case (the
  route tables and the config file) are only reachable that way, and become useful once shared.

Limits that shape the session:

| Limit | Value | Consequence |
| --- | --- | --- |
| Sandbox rate limit | 60 requests per 10 s per address (was 20 until 2026-10-01) | Every platform read comes from the app box's one address; keep heavy agent reads one at a time |
| API rate limit | 60 requests per 10 s per address | Fine with two people on two networks |
| Sandbox memory | 400 MB of RAM, then up to 400 MB of swap | Start every session from a fresh container (`session.sh fresh`) |
| Logs `filterPattern` | Ignored by LocalStack | Agents read whole groups; the simulation keeps each group small |
| CloudWatch data | Cannot be deleted | A clean chart needs a fresh container |
| The landfall CLI | macOS and Linux | A guest on Windows takes part from the browser |

## The three acts

Details, numbers and the answer are in SCENARIO.md.

1. **Healthy system (about 10 minutes).** Both people join a warm-up room, connect their agents and
   build a baseline wall. The host arms the fault; it fires at a minute nobody knows.
2. **The cascade (about 45 minutes).** Five services degrade in an order that points away from the
   cause. It takes two independent fixes by two people, and the first alone does not bring recovery.
3. **The aftershock (about 10 minutes).** A pipeline reverts the first fix. The system degrades
   gracefully this time, a new room opens, and what the second brain learned from act 2 is offered
   to it and names the cause quickly.

## Running a session

### Two days before

- Send the guest [GUEST-GUIDE.md](GUEST-GUIDE.md) (or its published page). Ask for their operating
  system, their coding agent, and whether the three checks at the end of the guide passed.
- Confirm the guest's invitation shows as accepted (Settings, Members), with role `responder` or higher.
- Run a full dry run (below) with the second seat from `demos/recording`.

### T-45 minutes, off the call

Nothing should be merged to `dev` today. A merge deploys by itself whenever GitHub Actions has
minutes, and a deploy restarts realtime and the core services.

The second brain must not already know the answer. Since 2026-10-02 it learns from every resolved
room with nobody accepting anything, so a dry run on production teaches it this scenario. Open
Company second brain and check three places: the List has no lesson about route tables, the NAT
gateway or the checkout pool timeout; Improvements has none either; the Architecture view does not
already show the scenario's resources as assumed. See "After a dry run on production" below.

```sh
cd demos/live-session
./session.sh check              # sandbox up with ec2, API up, CLI login valid
./session.sh fresh              # a new LocalStack container: clean charts, low memory
./session.sh seed               # about 2 minutes
./session.sh live               # its own terminal window; never on a shared screen
./session.sh governance off     # an admission now needs the second person
```

Then:
- Browser signed in to app.landfalls.ai as the host. Agent terminal open in an empty directory, with
  `export AWS_PROFILE=landfall-sandbox` (the same profile the guest guide sets up). The directory must
  not be named `landfall`, and never the repo: the CLI holds back any shared text that contains the
  working directory's name, and every log group and bucket here has `landfall` in it. Use `~/gameday`.
- Have `assets/web-edge-runbook.md` ready to upload.
- Do not run `./session.sh reveal`. `./session.sh status` is safe.

### On the call

| Clock | Beat |
| --- | --- |
| 0:00 | Hello. The guest signs in and opens the organization |
| 0:03 | Host declares the warm-up room: "Game day warm-up: baseline check on web-edge", lowest severity, and pastes its link into the call chat in the form `https://app.landfalls.ai/?warroom=1&slug=landfall&incident=<id>` (the id is in the host's address bar; other room URLs can land a new member on the Overview). Each person uses Share, Share with agent, and pastes that link into their own agent |
| 0:08 | Host uploads and pins the runbook, asks Beacon for a baseline wall (5xx by region, healthy targets, database connections, from the web-edge connection). Then, off screen: `./session.sh arm 4-9` |
| 0:12 to 0:17 | The fault fires on its own. About 3 minutes later the feed prints the alert and macOS shows a notification |
| on the alert | Host declares the incident with the alert's words: "Checkout and catalog 5xx on E123ABC, every edge region", SEV2. Both move to the new room and join their agents again |
| +2 | If Beacon has not started on its own, click Start investigation. Read its first conclusion together, then split the work with a mention: one person takes network and AWS, the other application and data |
| +5 to +25 | Parallel investigation. Findings posted, one contested, others corroborated |
| +25 | Fix A is suggested, applied in a terminal by its owner, recorded as applied. The wall shows payments recover and 5xx stop at a plateau |
| +27 to +38 | "Why is it still down." The second cause. Fix B suggested and applied by the other person |
| +38 to +48 | Recovery on the wall, the queue drains. Comms update approved, resolve, postmortem. Within about a minute of resolving, the room shows a "second brain learned" card: open one lesson and read why it is held |
| +50 | Off screen: `./session.sh drift`. About 3 minutes later the second alert. Host declares "Card payments failing, checkout is serving", SEV3. New room: its related card offers the lessons the first room taught, with the first room under Similar incidents |
| +60 | Fix A reapplied. Debrief: what helped, what got in the way, what the guest would want next |

This is a live investigation, not a script. When the room stalls for three minutes, use a nudge from the
last section of SCENARIO.md. Ask, never tell.

### After the call

```sh
./session.sh governance on      # restore "Admins may admit items directly"
# Ctrl-C the live terminal
./session.sh mem                # note the sandbox's peak memory for next time
```

Resolve any room still open. The sandbox can stay as it is; the next session starts with `fresh`.

## Dry run

The same steps with the host in both seats, or with `demos/recording`'s second identity:

```sh
./session.sh fresh && ./session.sh seed && ./session.sh live      # terminal 1
./session.sh fault                                               # terminal 2: no waiting
./session.sh fix --routes=partial        # one table: payments come back by a third
./session.sh fix --routes=independent    # all three: the plateau
./session.sh fix --config=shed           # recovery
./session.sh drift                       # the aftershock
```

Declaring a room through the API (`POST /o/landfall/triggers`) does not start Beacon. The Start
investigation button does, or `POST /o/landfall/incidents/<id>/diagnose`.

A local rehearsal needs a LocalStack with EC2 (`SERVICES=s3,logs,sts,cloudwatch,ec2`) and
`SANDBOX_URL=http://localhost:4566 ./session.sh seed`.

### After a dry run on production

Resolving the dry-run rooms makes the second brain learn the scenario. Before the real session:

- Retire every lesson the dry run taught (Company second brain, List, open the lesson, retire it)
  and dismiss its improvements. A retired lesson is not offered to a later room, and the related
  card reaches an earlier room only through a lesson, so the dry-run rooms stop being suggested.
- The Architecture view keeps the resources the dry run assumed. Removing one from the view leaves
  a marker that stops the learning pass from adding it again, which would also stop the real
  session from drawing it. Deleting the rows is a database operation the operator decides on.
- `./session.sh fresh`, and clear the local session state.

### Rehearsal record (2026-10-02, production)

Two rooms, Landfall 169 (the cascade) and Landfall 170 (the aftershock), after the self-learning
brain was deployed.

| Check | Result |
| --- | --- |
| Beacon investigates through the web-edge connection | 16 queries, unaffected by the new connection scoping |
| Learning after resolve | A "second brain learned" card about 36 seconds after resolve: 4 lessons, 5 contributing factors, 5 recommendations |
| The aftershock room | Offered the first room and three lessons on its related card |
| Use outcomes | Recorded for the offered lessons when the aftershock was resolved |

Cleaned up the same day: 5 lessons retired, 8 improvements dismissed, the sandbox recreated. Still
there: 8 assumed resources and 7 dependencies on the Architecture view (payments, checkout,
checkout-db, cardnet.example, the NAT gateway and three route tables). They are context Beacon can
read, so they are a hint. Removing them is the operator's call.

## What was changed on the production box (2026-10-01)

Applied directly to the running box the way #2282 was, and made permanent in the Terraform templates by
this change:
- LocalStack `SERVICES` gained `ec2`. Only the `localstack` container was recreated.
- The sandbox rate limit went from 20 to 60 requests per 10 s. Caddy was restarted (a few seconds).

Backups of both files sit beside them in `/opt/landfall` (`*.bak-20261001T*`). The SSM compose and
Caddyfile parameters catch up on the next planned Terraform apply.

## Measurements (2026-10-01)

| What | Value |
| --- | --- |
| Production box before the change | 1846 MB RAM, 313 MB available, 1000 MB of 2047 MB swap used; sandbox container 268 MB |
| After recreating the sandbox with EC2 | Sandbox container 94 MB; 466 MB available; 603 MB swap used |
| Local LocalStack, same 400 MB cap, after `seed` (VPC, 3 NAT gateways, an hour of history) | about 250 MB |
| The same after a 40-minute rehearsal at twice the hosted write rate, with CLI reads | about 310 MB, flat for the last 25 minutes. The feed's writes do not grow it; reads do |
| Hosted sandbox 12 minutes into the dry run (seed, feed, Beacon's investigation, eight live cards) | 252 MB; the box had 264 MB available and 1331 MB of swap free |
| Hosted dry run, room Landfall 168 | Alert 2 min 45 s after the fault; Beacon concluded in 80 s; eight cards, no failed build; no request throttled |
| Container limit on the box | 400 MB RAM plus 400 MB swap before the kernel would kill it |
| `seed` | about 110 requests, 2 minutes at the default pace |
| `live` | about 15 requests per 20 s tick |
