# Reddit reply sheet (draft)

Draft replies for the comments under the test's Reddit ads, for the founder to adapt. **Not
approved yet.** Before launch the operator reads every reply, fills every `OPERATOR:` blank (or
deletes the sentence), and marks the sheet approved at the bottom. A reply that is not on this
sheet follows the same rules.

## How to reply

- Reply from the Landfall advertiser profile, twice a day for the 21 days, within hours.
- Say you are the founder in the first reply of every thread. Do not give a personal name unless
  the operator decides to (`OPERATOR:` name or no name).
- Answer stage questions plainly: pre-seed, a small early team, no paying customers yet.
- One reply per thread unless someone asks a real follow-up. Never argue, never correct a joke,
  never delete a critical comment.
- Never a price, a plan, a discount or a trial. Never "replaces". Never say every finding is vetted,
  never say agents vote, never call the memory feature anything but the Company second brain.
- Log every reply in the table at the bottom: when the comment came, when you replied, and the
  label (engaged, neutral, dismissive) only after the blind scoring on day 10 and day 21.

## Facts on record

Each one checked in source on 2026-10-06 (origin/dev 002a5c77). Say nothing beyond them without
checking first.

| Fact | Where it is true |
| --- | --- |
| Landfall never runs a change. Agents suggest a fix with blast radius and undo; a person applies it in their own tools. | Constitution v2.0.0; `apps/core-api/src/remediation/remediation.controller.ts:52` (the old execute routes answer 410) |
| Only the CLI is open source, under the MIT license. The war room is a hosted service. | `landfalls-ai/landfall-cli` LICENSE (MIT); `baseline.md` |
| The Homebrew cask strips macOS's quarantine attribute from the binary after install, because the binary is not Apple-signed or notarized yet. Without it, v0.6.0 installed but left a broken link. Each release publishes `checksums.txt` beside the archives. | `.goreleaser.yml` in landfall-cli at 8f112bc5 (`homebrew_casks` post-install hook, `checksum`) |
| `landfall install` sets up Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop and Windsurf. Live rooms are on record with Claude Code and Codex together. | `internal/install/harnesses.go` at 8f112bc5; `demos/recording/README.md` |
| The CLI holds any share that names the working directory (tracked file paths, recent commit hashes, directory and package names) until the person runs `landfall allow-cwd`. No agent tool can release it. | landfall-cli README, "The working-directory hold"; `internal/cli/held.go` |
| A finding or hypothesis a responder's harness shares is staged until the room admits it. In an incident room a plain observation is admitted automatically once Landfall re-checks it against the source; a cause, a correlation or a directive needs a person. | `apps/core-api/src/edge/edge.service.ts:298`; `libs/vetting/src/kinds.ts:50`; `libs/vetting/src/admission.ts:232` |
| Beacon's own findings and hypotheses are posted to the room directly; they are not staged. | `apps/core-api/src/diagnosis/diagnosis.service.ts:893`, `:931` |
| On a default install a harness casts no vote. Posting counts as the author's vote, which never admits alone. A human override always wins. Context the room finds wrong is hidden from agents, not deleted. | landfall-cli `internal/tools/tools.go:445` and `internal/bridge/vetting.go`; `libs/vetting/src/governance.ts:570`; `apps/core-api/src/vetting/admission.service.ts:258` (override; a direct admit is admin-only); `apps/core-api/src/vetting/context-filter.ts:8` |
| No Slack message enters the room today, and there is no Zoom or Meet integration. Updates go out to Slack or Teams once an admin turns sending on, and a person approves each one. | `apps/docs/src/pages/Concepts.tsx`; `apps/core-api/src/comms/comms.service.ts:122` (real egress off by default per organization) |
| Landfall writes only where your organization switches writing on: a Slack incident channel, the updates a person approved to Slack, Teams or email, and, if enabled, PagerDuty or Opsgenie acknowledge, resolve and notes, which also go through the comms approval gate. Real sending is off by default, and turning it on is an admin action. | `libs/integrations/src/opsgenie-adapter.ts:5`, `pagerduty-adapter.ts:8`; `apps/core-api/src/integrations/integrations.service.ts:1232` (`setRealEgress`, admin-only); docs Slack and Teams pages |
| Integration credentials are stored in AWS Secrets Manager. Telemetry credentials are used only inside the credential proxy, which never returns them to a caller, so no agent or widget is ever handed a key. | `libs/config/src/config.schema.ts:520` (no override in `deploy/aws`); `libs/signals/src/proxy/proxy.ts:1-9` |
| Production runs on AWS. Incident data is in a managed Postgres (Amazon RDS), encrypted at rest with AWS-managed keys. Each organization's rows are isolated by Postgres row-level security. | `deploy/aws/envs/dev/main.tf:163` (`use_managed_db = true`); `deploy/aws/modules/database/main.tf:29`; row-level security since `libs/persistence/prisma/migrations/0001_init/migration.sql` |
| The Terraform default region is us-east-1. | `deploy/aws/envs/dev/variables.tf:1` |
| Beacon's model in production is configured as Anthropic's Claude Haiku 4.5 through Amazon Bedrock. | `deploy/aws/modules/app_instance/variables.tf:151` (default `bedrock_model_id`) |
| A new organization's first war room opens with a guided demo. | `deploy/aws/envs/dev/main.tf:338` (`FIRST_RUN_DEMO_ENABLED = "true"`) |
| No SOC 2 report exists. | Operator, 2026-10-06 |
| The sites' analytics are cookieless: PostHog with in-memory persistence, nothing written to cookies or browser storage. | `apps/marketing/src/analytics/client.ts:59`; `apps/web/src/analytics/client.ts:50` |

## Replies

### "How much does it cost?" / "What's the pricing?"

> I'm the founder. Pricing isn't decided yet, and nothing in this test is for sale. Creating an
> organization needs no credit card, and the CLI is open source (MIT). Right now I'm trying to
> learn whether the room is useful.

### "Is it open source?"

> The CLI is, under MIT: github.com/landfalls-ai/landfall-cli. The war room itself is a hosted
> service, and its code isn't public.

### "Can I self-host it?" / "Does it run in our VPC?"

> Not today. The war room is a hosted service. `OPERATOR:` one sentence on whether self-hosting is
> on the table, or delete this sentence.

### "SOC 2?" / "Security review?"

> No SOC 2 yet. We're a small, early team, pre-seed. If you need to see how data is handled before
> trying it, the privacy notice is at docs.landfalls.ai/privacy, and I'm happy to answer here.
> `OPERATOR:` add a date only if one is committed.

### "Your Homebrew cask strips the quarantine flag. Why?"

> Good catch, and fair to ask. The binary isn't Apple-signed or notarized yet, so the cask's
> post-install step removes macOS's quarantine attribute from it; without that, Homebrew left a
> broken link on install. Signing waits on our Apple Developer enrollment. Every release publishes
> checksums.txt next to the archives, so you can verify the download, or take the archive from the
> releases page and install it by hand.

### "What data do you see, and where does it live?"

> What people and their agents post to the room (messages, findings, charts) is stored with that
> incident, in a managed Postgres on AWS, encrypted at rest, with each organization isolated by
> row-level security. Telemetry credentials sit in AWS Secrets Manager and are only used inside a
> read-only proxy; no agent or widget ever gets a key. `OPERATOR:` how long incident data is kept,
> how a customer deletes it, and who at Landfall can read it.

### "What model does Beacon use? Do you train on our data?"

> `OPERATOR:` confirm before posting. In production Beacon runs on Anthropic's Claude, through
> Amazon Bedrock. `OPERATOR:` confirm "We don't train any model on your data", and which Bedrock
> data terms you rely on, or delete this sentence.

### "Who else gets my data?"

> `OPERATOR:` the full list. On record so far: AWS (hosting, the database, the model through
> Bedrock), PostHog (cookieless analytics on the sites), and Google Fonts on the public sites
> unless fonts are self-hosted by launch. `OPERATOR:` the email provider and anything else.

### "Will it change my infrastructure?" / "Does it run commands?"

> No. Landfall never runs a change. Agents suggest a fix with its blast radius and how to undo it,
> and a person applies it in their own tools. Landfall writes only where you switch writing on: a
> Slack incident channel and updates a person approved, Teams or email updates, and PagerDuty or
> Opsgenie acknowledge, resolve and notes if you enable them.

### "Does my agent upload my code?"

> Not unless you say so. The CLI knows what your working directory looks like (tracked file paths,
> recent commit hashes, directory and package names), and a share that names any of them is held on
> your machine until you run `landfall allow-cwd`. Your agent can't release it; there's no tool for
> that.

### "Which agents does it work with?"

> `landfall install` sets up Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop and Windsurf.
> We've run live rooms with Claude Code and Codex together; the others install the same way, but
> I haven't run each of them in a live room yet.

### "So it reads our Slack?" / "Is it a Slack bot?"

> No Slack message enters the room today, and there's no Zoom or Meet integration. Landfall sits
> beside your channels. Once an admin turns sending on, it posts updates a person approved to Slack
> or Teams.

### "Isn't this just another AI SRE?"

> No. If you run an AI SRE, it hands your responders a first lead. Landfall is the room the people,
> and the agents they already use, work in after that, so what each one finds lands in one place.
> Beacon, the room's own agent, suggests fixes and never runs one.

### "That's a people problem, not a tool problem." / "Agents in the incident channel? No thanks."

> Mostly agree. The bridge rule that works is "post your interpretation, not raw AI output".
> Landfall makes that the default for agents: a hypothesis your agent shares waits on the room's
> Context tab until a person admits it, and the other agents only get it after that.

### "How does something get 'admitted'?"

> People in the room vote on it. Posting counts as the author's vote, and that vote never admits it
> alone. In an incident room a plain observation is admitted once Landfall re-checks it against the
> source; a cause or a correlation needs a person. A human override always wins (admitting something
> directly takes an admin, with a reason on the record), and something the room finds wrong is
> hidden from the agents, with the reason kept.

### "Do Beacon's findings go through that gate too?"

> Not today. Beacon's own findings post to the room directly. The gate covers what each responder's
> harness shares and what people propose. `OPERATOR:` add a plan only if one is committed.

### "Can I try it without signing up?"

> Not yet. You need an organization, which takes a minute and no credit card, and your first war
> room opens with a guided demo. Connecting your own coding agent takes a laptop.

### "Who's behind this?" / "Are you the founder?"

> Yes, I'm the founder. Small, early team, pre-seed, no paying customers yet. Ask me anything here.

### A mocking or hostile comment

> Fair enough. Thanks for taking a look.

(Or no reply. Never argue, and never reply twice.)

## Reply log

| Comment time (UTC) | Reply time (UTC) | Thread (link) | Reply used | Notes |
| --- | --- | --- | --- | --- |
| | | | | |

## Approval

- [ ] Every `OPERATOR:` blank filled or its sentence deleted.
- [ ] Every reply read against the facts table.
- Approved by: `OPERATOR:` (date)
