# Landfall CTF — the live incident game (feature 022)

A capture-the-flag incident where **humans and AI agents investigate together**.
LocalStack is seeded with a broken CloudFront/checkout stack; the central Diagnosis
Agent and any number of teammates (each with their own Claude Code / Codex) race to
find the root-cause chain. Every finding lands on one shared timeline in realtime; the
status page and postmortem reflect the whole crew.

## 0. Prerequisites
- Docker running, repo bootstrapped: `pnpm install && pnpm nx run persistence:db:generate`
- The AWS CLI installed (only used against LocalStack — never real AWS).

## 1. Boot the stack
```bash
pnpm dev:up                       # includes localstack on :4566 + mailhog on :8025
pnpm nx serve core-api            # :3001  (run DIAGNOSIS_AUTOSTART=true to auto-run the agent)
pnpm nx serve web                 # :5173
```
The LocalStack container auto-seeds demo ECS/CloudFront resources on ready
(`deploy/docker/localstack/init/seed.sh`).

## 2. Create the org + an ingest token (game master)
Sign in at http://localhost:5173 (magic-link email shows in MailHog), create an org
(note its `slug`). Grab your session token from the browser devtools
(`localStorage['landfall.accessToken']`), then mint the per-tenant ingest token the
simulator uses to fire the trigger:
```bash
export SLUG=<your-slug> TOKEN=<session-token>
export INGEST_TOKEN=$(curl -s -X POST http://localhost:3001/o/$SLUG/triggers/ingest-token \
  -H "Authorization: Bearer $TOKEN" | jq -r .token)
```

## 3. Start the game — plant flags + open the war room
```bash
TRIGGER_BASE_URL=http://localhost:3001 INGEST_TOKEN=$INGEST_TOKEN \
  pnpm nx run simulation:ctf
```
This plants the flags into LocalStack, writes the fault telemetry (and STOPS at the
fault — the environment stays broken), fires the trigger (a war room opens), and prints
the **game-master card**: the flags, the created incident id, and the participant AWS
CLI setup. Open the incident from the web app and keep it visible — the main window.

**The flags (game-master eyes):**
| flag | planted issue | captured with |
|---|---|---|
| deploy-correlation | 14:32 deploy web-edge v2.3.1 at the 5xx spike | `aws logs filter-log-events --log-group-name /landfall/deployments/web-edge` |
| scaled-to-zero | ECS `landfall-demo/checkout` desiredCount=0 | `aws ecs describe-services --cluster landfall-demo --services checkout` |
| crash-loop | checkout FATAL db-pool crash loop | `aws logs filter-log-events --log-group-name /landfall/services/checkout --filter-pattern FATAL` |
| root-cause-env | `production.env` ships `DB_POOL_MAX=0`; bucket world-readable | `aws s3 cp s3://landfall-ctf-config/web-edge/production.env -` + `aws s3api get-bucket-policy --bucket landfall-ctf-config` |

## 4. Each participant: point a dedicated AWS CLI at LocalStack
```bash
aws configure set aws_access_key_id test --profile ctf
aws configure set aws_secret_access_key test --profile ctf
aws configure set region us-east-1 --profile ctf
export AWS_PROFILE=ctf AWS_ENDPOINT_URL=http://localhost:4566
aws sts get-caller-identity        # sanity check
aws ecs describe-services --cluster landfall-demo --services checkout   # start hunting
```

## 5. Connect two Claude Code investigators (the killer feature)
Install the CLI once (`brew tap landfalls-ai/landfall && brew install landfall`), then either run
`landfall install` (auto-registers every coding agent it detects on your machine — see
[`landfall-cli`'s README](https://github.com/landfalls-ai/landfall-cli)) or register just Claude
Code directly: `claude mcp add landfall -- landfall serve`

In the war room click **›_ Share with agent** → Copy instructions, and paste into a
Claude Code session. It calls `join_war_room` and starts investigating. Do it again for
a second teammate/agent (each share link is single-use). Give them the LocalStack CLI
profile from step 4 and a nudge: *"Investigate the Landfall incident. Use the aws CLI
(profile ctf) to inspect ECS/S3/logs, post findings, and build a dashboard widget for
what you find."*

Each agent can:
- `post_finding` / `raise ... ` → appears in the main window **instantly** (realtime).
- `post_widget {widgetType,title,data}` → builds **their own sub-investigation
  dashboard**. Click their tile in the presence strip (or their crew chip) to open it.
- `get_updates` → pull what the other investigators found.

The central Diagnosis Agent (Start investigation, or `DIAGNOSIS_AUTOSTART=true`) also
calls `read_room_activity` to build on what the humans/edge agents posted. Point it at
the live LocalStack data with `DIAGNOSIS_DATA_SOURCE=live` on core-api.

## 6. Watch it all converge
- **Main window** updates live as anyone posts a finding (021 realtime).
- **Sub-investigations** — click any participant tile → their dashboard + trail.
- **Status page** (Status page link) — the "Live investigation" feed lists findings
  from every participant (human + agent) as they land.
- **Postmortem** (Postmortem link) — the Participants section includes every teammate's
  edge agent **and** the central Diagnosis Agent, each with their contributions.

## Reset
`pnpm dev:down && pnpm dev:up` gives a clean LocalStack; re-run step 3 for a new round.

## Guardrails (unchanged)
Agents only ever **propose** remediations (human approves + executes); edge widgets are
data-only (no code); the central agent has no write/execute tool; edge session tokens
are incident-scoped; LocalStack uses dummy `test/test` creds — never real AWS.
