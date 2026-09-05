# Open work — what's left, and why each item is still open

## Added 2026-09-05 (deploy outage after PR #2185): the app instance has no headroom

`api.landfalls.ai` was down ~40 minutes on 2026-09-05 because the dev redeploy recreated five
Node services at once on a `t4g.small` (1.8 GB, no swap); the host wedged and needed an EC2
reboot. Record: `specs/20260905-104436-buzz-acp-integration/incident-deploy-2026-09-05.md`.
Fixed in the same follow-up PR: the redeploy is staged one service at a time with health waits,
and the module's `redeploy_commands` provision a 2 GB swapfile (the current instance got its
swapfile by hand during the incident; the redeploy step makes that idempotent rather than drift,
without the instance replacement a `user_data` edit would force). Still open:

1. **Instance sizing.** Ten containers on 1.8 GB leaves ~300 MB free at rest. Either move to
   `t4g.medium` (a `deploy/aws/envs/dev/main.tf` change that replaces the instance; the Caddy
   cert volume survives by design) or move the Node workers off the API box.
2. **No memory or disk metrics.** The CloudWatch agent is not installed, so there was no
   `mem_used_percent` or `disk_used_percent` to read during the incident; only CPU and status
   checks exist. Install it in `user_data` and alarm on both.
3. **Fail-fast redeploy.** `redeploy-compose.sh` waits on the SSM command until the workflow's
   own timeout; a hung host held the agent's queue for 30+ minutes. Give the SSM command a
   per-command timeout below the workflow's and cancel it on the way out.
4. **Session-manager-only access** worked as designed for diagnosis once the box was back, but
   while it was wedged nothing could reach it; the reboot was the only lever. Consider the EC2
   serial console (needs a local user password set in `user_data`) as a last-resort door.

**Generated 2026-07-31.** Every spec that is not blocked upstream is **implemented and merged**.
Nothing below is unwritten code waiting to be written, with two small exceptions noted as such.

> ⚠️ **This file is dated 2026-07-31 and has not been refreshed since** (aside from the 033 removal
> below). §4's time-gates were written against that date — several have since cleared: 040 T009/T010
> (24h clean logs, started 07-31) and 039 T031 (48h collection, started 07-31) are both now well past
> their wait window as of 2026-08-07 and worth a real re-check; only 039 T032 (~2 weeks) is still short.

The purpose of this file is to separate three things that get conflated in a task list:

- **Process** — someone must talk to a person or click a console. No code involved.
- **Technical** — a real engineering or operations action.
- **Time-gated** — nothing to do but wait for data to accumulate.

Read `tasks.md` in each spec for the authoritative per-task detail; this is the map, not the territory.

---

## Added 2026-08-31 (Landfall Edge, T077): the CLI caches a 30-day refresh token as plaintext JSON

**Recorded rather than inherited.** `external/landfall-cli/internal/auth/credentials.go` writes the
cached session — including a **refreshable 30-day refresh token** — to `credentials.json` as
plaintext, in a `0700` directory at file mode `0600` (`:170`, `:188`, `:201`). Filesystem permissions
are the entire protection: any process running as that user, any backup, any sync client and anything
that reads the home directory gets a live 30-day credential to the customer's war rooms.

**What Landfall Edge does about it: does not repeat it.** The Edge daemon's local key lives in the
**macOS Keychain** (T028, `apps/edge/src/daemon/mirror/crypto.ts`), never in a config file, and the
local mirror's payload columns are AES-256-GCM. Constitution II is the reason, and the point of
writing this down is that "the CLI does it that way" is exactly the argument that would otherwise
have made the plaintext file look like the house pattern for a new component to follow.

**Why it is not fixed here.** `landfall-cli` is a separate public repository and FR-032 keeps it
**unmodified** for this feature — Edge is a second, coexisting client, not a rewrite of the first.
Fixing it is a PR in `landfalls-ai/landfall-cli` (Keychain on macOS via `security`, `libsecret` or an
age-encrypted file elsewhere), sequenced independently. *Technical, small, not this feature's.*

**Not a regression, and not new.** It is pre-existing behaviour, unchanged by Landfall Edge, and it
is listed here so it is visible rather than because this feature made it worse.

---

## Added 2026-08-11 (feature 099): identity stitching breaks the golden-path funnel

The saved funnel view built for feature 099 reports **0.00% end-to-end conversion** on a
period when registrations demonstrably happened: 41 landing views, 6 call-to-action clicks,
2 signups started, 0 completed *as the same person in order*.

The registrations are real. The linkage is not. A marketing-site visitor is identified by an
ephemeral per-visit id that is carried into the application and merged with the account at
signup. Some events do carry it, so the mechanism partly works, but not reliably enough for
a strict ordered funnel to hold; where the merge misses, one person's journey is recorded as
two unrelated people.

This is a **different defect from the one 099 fixed**. That one was events that were never
sent (the invitation path had no tracking at all). This one is events that are sent but not
attributed to the same person. Fixing the first did not fix the second.

Consequence: 099's FR-004 (analytics reconcilable against the authoritative record) is not
yet satisfiable end to end, because a funnel that cannot follow one person from first visit
to registration cannot be reconciled against anything. Every count reported in 099 was taken
from the database rather than analytics, which is why those numbers stood up.

*Technical, unestimated: instrument where the merge is expected and confirm whether the
ephemeral id survives the navigation into the app, before changing anything.*

## ACCEPTED RISK 2026-08-10 (feature 092, FR-017): unattended merges deploy straight to production

**This is a recorded, accepted risk, not an open task.** It is written down because FR-017
requires it be chosen deliberately rather than discovered during an incident.

**What is true.** Feature 092 put `app.landfalls.ai`, `api.landfalls.ai` and
`docs.landfalls.ai` in front of the environment defined by `deploy/aws/envs/dev`, and the
operator promoted that environment to production (spec 092, Q2). Every merge to the `dev`
branch triggers `deploy-aws-dev.yml`, which rebuilds images and rolls them onto that same
instance. Merges to `dev` include unattended ones from the autonomous pipeline
(`pr-shepherd`, `consolidate.sh`). So an agent-authored PR that passes `verify` can reach
production with no human in the loop at the moment of deployment.

**Why it is accepted rather than fixed now.** Traffic is small and mostly the operator's own
(measured 2026-08-10: 1 organization, 3 sign-up starts, most sign-ins from the twice-daily
onboarding audit). Standing up a genuine non-production environment is real infrastructure
work with real ongoing cost, against a $200 evaluation budget. Blocking the pipeline instead
would stall the delivery loop this project runs on.

**Mitigations actually in place**, not aspirational:

- `verify` (lint, typecheck, unit tests) gates every PR into `dev`; nothing merges red.
- Every autonomous PR is reviewed by a separate routine before `pr-shepherd` will move it,
  with a 3-strike circuit breaker to `needs-human`.
- `deploy-aws-dev.yml` ends in a health check against the API and fails the run loudly if
  the deploy left the service broken.
- The deploy is a container roll on one instance, so reverting is a revert commit plus the
  next deploy, not a restore.

**What would retire this risk.** A separate non-production environment for the pipeline to
deploy to, leaving production behind a deliberate promotion. That is the structural fix;
everything above is interim. Tracked alongside the other consequence of promotion: `envs/prod`
now describes an environment that will never be applied as written and should be repurposed
or deleted rather than left as a decoy.

---

## Added 2026-08-10 (feature 086): the global connector address is live but never round-tripped through a real client

`{base}/mcp` (feature 086's org-agnostic connector entry point, merged #1274) is deployed and its
discovery/refusal shapes are confirmed against live `api-dev.landfalls.ai` — but that was checked
with `curl`, not a real OAuth handshake. Nobody has yet driven a real assistant (or the MCP
Inspector) through sign-in → the org picker → consent → a tool call over this address, which is
exactly the class of gap feature 042's own header warns about ("nothing in its test suite was a
client"). Separately, three things remain genuinely outside engineering's ability to finish:
deciding a production hosting target (today's only live environment is `dev`, documented elsewhere
as interim), producing the non-engineering submission assets a directory listing needs (branding,
listing copy, a privacy policy URL — none exist on the site today), and the actual submission
through whichever vendor's process (Claude and ChatGPT run entirely separate directories with
separate submissions — neither has been started). One concrete technical gap the submission portal
flags by name **has since been closed**: every tool now carries MCP `annotations` (`title` +
`readOnlyHint`/`destructiveHint`, PR #1312). *Technical (the Inspector round trip, T020) + Process
(hosting decision, legal pages, submission, T021–T022) — full checklist and the submission
portal's own step-by-step in `specs/086-global-connector-entry/directory-submission.md`.*

## RESOLVED 2026-08-10 (operator direction): `apps/marketing` now serves `landfalls.ai`

Was: "`apps/marketing` deploys NOWHERE — every marketing change since 054 is dark." The
operator took the hosting decision this finding was parked on: the existing apex
infrastructure (CloudFront `E2LSI569YJTAJO` → `s3://landfall-prod-marketing`, which had been
serving `apps/landing`'s splash since 2026-07-30) now serves the real `apps/marketing` build,
CTAs pointed at the dev app (`dev.landfalls.ai`) and dev docs (`docs-dev.landfalls.ai`).
`deploy-aws-dev.yml` gained a `deploy-marketing` job so marketing changes ship on every dev
merge like web/docs — gated on the `MARKETING_DEPLOY_ENABLED` repo variable until an operator
applies the deploy role's marketing S3/CloudFront grant
(`terraform apply -target=module.deploy_role` in `envs/dev`), then flips it to `true`.
Remaining slice of the original finding: `apps/landing` no longer serves anywhere — delete or
repurpose it (the billing/gateway "no service without a route" precedent).

## Added 2026-08-10 (feature 081): integration suites are environment-sensitive to a local LocalStack

Feature 036's first-run demo seed is best-effort at org creation: it aborts in CI (nothing
answers `DEMO_AWS_ENDPOINT_URL`) but **succeeds on any dev machine running `pnpm dev:up`**
(the dev-stack LocalStack answers on `:4566`), silently prepending a demo incident to every
organization a Testcontainers suite creates and shifting every `{Org} N` display id that
suite asserts. Same suite, two verdicts, decided by what happens to be listening on a port.
`mcp-connector.integration-spec.ts` now pins `DEMO_AWS_ENDPOINT_URL` to a dead address at
module load (feature 081), but **any other integration suite asserting incident numbers has
the same latent split** — green in CI, red locally with the dev stack up. *Technical, small:
either pin the env in `bootstrap.ts` for every suite, or make the seed opt-in under test.*

---

## Feature status

| Spec | State | Open |
|---|---|---|
| **043** tenant IdP federation | 🟡 slices 1–5 implemented, **default-OFF** (`TENANT_IDP_ENABLED=false`); **slice 6 deliberately not implemented** | see below |
| **034** context-confidence fabric | ✅ implemented, merged, **default-OFF** (`ADMISSION_GATE_ENABLED=false`) | 0 / 42 |
| **038** usage analytics | ✅ implemented, merged; **deployed to dev's live web app** | 6 / 64 |
| **039** log collection | ✅ implemented, **applied and verified on live dev** | 5 / 38 |
| **040** self-monitoring | ✅ implemented, merged, **default-OFF** (`SELFMON_ENABLED=false`) | 12 / 68 |
| **035** secured AWS infra | ✅ `dev` + shared (DNS/budget/audit) + US4-for-dev **re-verified live 2026-08-07** against real AWS, not just re-read; marked `completed` in autopilot state so it stops looking like open work. 🟡 `envs/prod` genuinely **never applied** — see §5.1 | dev/shared: done; prod: not started |

~~**033** buzz integration~~ — removed 2026-08-07. Never had a spec, only a
`BRIEF.md` seed (`specs/033-buzz-integration/`), blocked upstream on ACP
having no remote/HTTP transport a hosted multi-tenant service could call
into. The seed file was deleted rather than left dangling; historical specs
that reference `033-buzz-integration` by name (e.g. `041`'s secrets-backend
work, which was written to unblock it) are left as written per repo
convention — they're point-in-time records, not live pointers.

---

## 1. Process — deliberately parked

These block **real end-user traffic only**. They do not block building, deploying, or dogfooding.
Dev's traffic is the operator and their tooling, so none of this is currently load-bearing.

| Task | What it needs | Why it can wait |
|---|---|---|
| **038 T062** | Counsel sign-off on the consent posture; a signed PostHog DPA; a `landfalls.ai` privacy-notice update disclosing **US** processing; a GDPR **Chapter V transfer assessment** | FR-016 / SC-008 gate *processing real visitor data*. No real visitors exist yet. |

**The Chapter V item is a consequence of a choice, not an inherent cost.** The design specified
PostHog **EU** precisely so this assessment stayed off the critical path; the deployed project is
**US Cloud** (`536427`) because that is the account that existed. Moving to EU discharges it and is
one env var plus a new project token and an SPA rebuild — no code change. See research.md Decision 1's
superseded note.

> ⚠️ Do not let "parked" decay into "forgotten". The moment the marketing site is publicly reachable
> with analytics enabled, these stop being paperwork and become a live compliance exposure.

---

## 2. Console actions — small, but not code

Someone with account access has to click these. Grouped here because they look technical in a task
list and are not.

| Task | Where | Note |
|---|---|---|
| **038 T004** | PostHog console | Enable the authorized-domains allowlist. This is the *only* mitigation for the public project key — worth doing even while parked. |
| **038 T005** | GitHub + local shell | Create labels `analytics-regression` and `automated`; export `POSTHOG_READ_API_KEY` (personal key, `query:read`) and `POSTHOG_PROJECT_ID=536427` locally. The read key is genuinely secret and per research Decision 7 belongs in the operator's shell, nowhere else. |
| **038 T030** | PostHog console | Build and save the `golden-path` funnel dashboard; record its URL in quickstart §7. |
| **038 T064** | PostHog console | Confirm free tier with **no payment method on file**, so quota exhaustion stops ingestion instead of billing. |
| **040 T055** | Judgement | The go/no-go gate before enabling self-monitoring. Depends on T009/T010 below. |

---

## 3. Technical — real work, ready to do

| Task | What | Blocker |
|---|---|---|
| ~~**040 T054**~~ | ~~`terraform apply envs/shared`~~ | **DONE — completed 2026-07-31, verified live** (`tasks.md` has the evidence note). This row was stale; corrected 2026-08-07. |
| **040 T009/T010** | Read dev's real 24h clean CloudWatch ingest, re-tune the alarm threshold | **T008 landed 2026-07-31 — the wait cleared 2026-08-01 and still hasn't been read.** This is what's actually gating T055/T056 below, not T054. |
| **040 T056** | Set `SELFMON_ENABLED=true` + topic ARN + org slug in dev SSM; redeploy | after T055 (i.e. after T009/T010) |
| **040 T057** | Run the rejection battery against the **live** endpoint while no subscription exists | after T056 |
| **040 T058** | `terraform apply` creating the SNS subscription | **must follow T057** — see ordering trap below |
| **040 T059/T060** | Live alarm→incident verification; stop/restart the instance to exercise the gap sweep | after T058 |
| **039 T022** | Trace correlation — needs an **authenticated** request against dev. Unauthenticated ones are rejected by the auth guard before anything is logged, so no `traceId` line ever reaches CloudWatch | needs a dev account |
| **039 T030** | Invoke the cost-report Lambda manually — **sends an email** | none |
| **039 T031** | Read dev's real `IncomingBytes`/`storedBytes`, extrapolate to a month | **collection started 2026-07-31 — the 48h wait cleared 2026-08-02 and still hasn't been read.** |

> 🪤 **Ordering trap, T057 before T058.** SNS's *first* delivery to a new subscription is the
> `SubscriptionConfirmation`. `signature_version = 2` must already be applied or that confirmation is
> rejected and the subscription silently never confirms. Verify the endpoint *before* pointing SNS at it.

---

## 4. Time-gated — nothing to do but wait

| Task | Needs | Started |
|---|---|---|
| **040 T009** | 24 hours of clean log volume, now that the OTel noise is fixed | fix landed 2026-07-31 ~21:30 UTC+3 |
| **040 T010** | Re-tune the ingest alarm threshold from T009's real number | after T009 |
| **039 T031** | ≥48h of collection before reading real `IncomingBytes`/`storedBytes` | collection began 2026-07-31 |
| **039 T032** | ~2 weeks of dev data to replace research.md Decision 3's estimates | after T031 |

**T009 is the longest-lead item and gates 040's enablement.** It could not start until the OTel
exporter loop was fixed, because that loop alone was ~5 MB/day — roughly 15% of dev's 34 MB/day alarm
threshold — which would have made the very first self-monitoring incident a junk one about our own
logging. That fix is now live and verified (OTel errors: ~20 per 5 min → **0**), so the clock has started.

---

## 5. Known gaps not tracked by any task

Found during implementation; each is real and none has an owner.

1. **`envs/prod` has never been applied.** Every feature now ships a prod path that is written but
   unverified — 039's log collection, 040's Terraform, and 038's landing-page half, which produces
   **zero** data until prod exists because `apps/marketing` deploys in prod only. This debt compounds:
   the longer it runs, the larger and riskier the first prod apply becomes.

2. **An SNS email subscription can sit `PendingConfirmation` forever, silently.** ✅ *Resolved
   2026-07-31, but the failure mode is permanent and worth a check in any runbook that creates one.*
   The `landfall-combined-alerts` subscription had been unconfirmed since 2026-07-30 — the AWS
   confirmation email had been **deleted to Trash** without being clicked. Nothing anywhere surfaces
   this: Terraform reports the subscription resource as created, the topic exists, alarms publish to
   it happily, and delivery just goes nowhere. For that whole period the $200 budget alerts and
   039's `landfall-dev-log-ingest-daily` alarm were firing into a topic with **zero confirmed
   subscribers**, and 040's entire answer to the self-monitoring paradox — which FR-010 calls
   non-negotiable — rested on a channel that had never worked.

   Both subscriptions (`landfall-combined-alerts`, `landfall-selfmon-gap-alerts`) are now confirmed.
   **After any apply that creates an SNS subscription, verify it rather than assuming:**
   ```
   aws sns get-topic-attributes --topic-arn <arn> \
     --query 'Attributes.[SubscriptionsConfirmed,SubscriptionsPending]' --output text
   ```
   `SubscriptionsPending` must be `0`. Note SNS confirmation tokens expire after ~3 days; past that
   the subscription must be recreated to get a fresh email.

3. **Docker Desktop's credential helper deadlocks on concurrent logins.** The image build/push
   provisioners log in per-image, so any `terraform apply` rebuilding more than one image can hang
   indefinitely at 0% CPU with no error. Worked around with `-parallelism=1` and an isolated
   `DOCKER_CONFIG`; the durable fix is a single login before the per-image builds.

4. **`pnpm install` / `db:generate` after every merge.** Three times in one day a merge left `main`
   red for a reason that was not merge breakage: an uninstalled new dependency (`argon2`, then
   `posthog-js`) and a stale Prisma client after migration `0016`. A post-merge hook or a CI check
   would stop this reading as breakage each time.

5. ~~**`apps/billing` does not use the shared structured logger.**~~ **Closed by removal.**
   `apps/billing` and `apps/gateway` were both deleted — each was an empty scaffold. Billing's
   implementation has always lived in core-api's `BillingModule`; gateway served one demo
   `/whoami` route, and the Socket.IO `/realtime` namespace everyone assumed it hosted has always
   run inside core-api (the Caddy `/socket.io/*` route pointed at it anyway, which is why realtime
   push was dead on `dev`). The packaging problem that made billing's logger awkward to adopt —
   the `@landfall/observability` barrel dragging in Terminus and Prisma — is unresolved and still
   blocks any future lightweight service: issue #168.

6. **RLS is INERT on `dev`, so the explicit tenant filter is the only isolation there.** `dev`'s
   `DATABASE_URL` uses the Postgres **superuser**, and Postgres exempts superusers from row-level
   security — so every `ENABLE ROW LEVEL SECURITY` policy in the schema is decorative on the one
   environment any feature is ever verified against. Every tenant-scoped query therefore carries an
   explicit `tenantId` filter as the **operative** isolation, not as defence in depth, and feature
   042's SC-009 ("0 cross-organization leakage") is single-layer there rather than the two layers its
   design assumes.

   This is not a defect in any one feature; it is a property of the environment that quietly
   downgrades the guarantee of all of them. **The durable fix is a non-superuser application role on
   `dev`** with `DATABASE_URL` pointed at it, so the policies actually engage — after which the
   application-layer filters become the redundancy they were always documented as. Until then,
   removing an "unnecessary" explicit tenant filter because "RLS covers it" is a data-isolation bug,
   and reviewers should treat it as one.

   **The same property holds in the core-api integration harness, and it is doubled there** (added
   2026-08-31, Landfall Edge T081): `bootstrap.ts` connects as the Testcontainers superuser AND
   builds its schema with `prisma db push`, which runs no raw SQL — so there are no policies and no
   `landfall_app` role to enforce, on top of the superuser exemption. A spec asserting that the
   database refuses a cross-tenant read there fails **by construction**, and one asserting that it
   allows an in-tenant read passes vacuously. `apps/core-api/test/integration/rls-role.ts` is how to
   get a genuinely enforcing connection in that harness: it replays the **committed** policy/role
   SQL (through `libs/persistence/test/apply-migrations.ts`'s own reader and splitter — never a
   hand-written copy of a policy) and connects as `landfall_app`, with a default-deny precondition
   so the connection is proven denied before anything is concluded from it. Use it rather than
   weakening such an assertion to match the harness.

7. **033 is blocked upstream, not by us.** ACP has no *stable* network transport — v1 is
   stdio/subprocess, and the transports doc still marks Streamable HTTP "In discussion" and says
   implementations "SHOULD support stdio whenever possible" — so a hosted, horizontally-scaled
   Landfall cannot be invoked through it. Worth re-checking periodically; nothing to build until that
   changes.

   **Two corrections, 2026-08-31 (feature `20260831-105509-landfall-edge`, plan.md correction 5 /
   T207).** *(a) The wording was too absolute.* This entry used to read "ACP is stdio/subprocess with
   **no network transport**", which reads as a permanent architectural fact and is not one: a
   Transports Working Group was announced 2026-04-22 with a draft WebSocket/HTTP RFD, and
   `@agentclientprotocol/sdk` 1.4.0 ships `./experimental/http-client`, `./experimental/ws-client` and
   `./experimental/server`, with `agent-client-protocol-http` on the Rust side. The operative
   conclusion — nothing *stable* to build on — survives; the phrasing did not.
   *(b) The blocker is **directional**.* It killed a **hosted Landfall invoked through ACP**. It does
   **not** reach a design where the ACP proxy runs **locally** on the investigator's own machine and
   the only network hop is Landfall's own outbound control-plane connection — topologically identical
   to what `landfall serve` has shipped since feature 012. That is the Landfall Edge Full tier, and
   this entry must not be read as blocking it.

   **Shipped for Buzz, 2026-09-05 (`specs/20260905-104436-buzz-acp-integration/`).** Direction
   (b) is now real code: Buzz Desktop's `buzz-acp` harness spawns `landfall-edge acp` on the
   responder's Mac, so Buzz is Landfall Edge's first attach host. What this feature deliberately
   leaves to `landfalls-ai/landfall-cli` (two owed follow-ups, sequenced after the monorepo side
   lands in `dev`): a `landfall install --buzz` flag that runs Buzz's `agents draft-create` with
   the persona for machines without Edge, and a real `landfall --version`/MCP `serverInfo.version`
   so the persona can check the 0.7.4 minimum instead of pointing at `brew list --versions`.

8. **035's T043 (no secret in Terraform state plaintext) fails, and always will under the current
   design.** `terraform show -json` on `envs/dev` state contains plaintext values for `aws_ssm_parameter`
   SecureString / `random_password` resources — normal Terraform behavior, not a regression. Mitigated
   at the backend: the state bucket (`landfall-terraform-state-692539599137`) has full
   `PublicAccessBlock` and default `AES256` SSE, so access control (not absence-of-plaintext) is the
   actual guarantee. Accepted, not fixed — verified 2026-08-07.


---

## Feature 043 — tenant IdP federation: what is deliberately left open

**Slices 1–5 are implemented** (identity model + the impersonation fix, provider configuration +
the SSRF boundary, web sign-in + the isolation battery, CLI + connector, linking/policy/break-glass)
and ship **default-OFF** behind `TENANT_IDP_ENABLED`. Migrations `0018`–`0020` are applied and
verified against a clean database.

### Slice 6 (T076–T084) is NOT implemented, and that is the design

Tasks T076–T084 remove Keycloak from the customer path and drop
`organizations.keycloak_org_id` / `sso_config` / `sso_enabled` and `users.keycloak_sub` in migration
`0021`. `tasks.md` states the precondition plainly: *"Nothing here runs until slices 1–5 are live and
soaked for one release."*

That is not caution for its own sake. `0021` is **forward-only**. Slice 3 flips identity reads from
`users.keycloak_sub` to `user_identities`; if that flip has to be rolled back, the column must still
be there to roll back *to*. Shipping the drop in the same release as the read flip is precisely how
an identity migration becomes an outage — which is why `contracts/db-migrations.md` puts `0021` in
release **N+1** and why implementing it now would violate the contract this feature was approved on.

**What a human must do to close slice 6**, in order:

1. Ship slices 1–5 and let them soak one full release.
2. **T078 first** — open the dual-accept window (a Keycloak credential for a previously-brokered org
   stays accepted, audited as `deprecated-broker-path`). This MUST precede T076, or narrowing to
   `isInternal` locks out the very organizations the window exists to protect.
3. T076/T077 — narrow the Keycloak branch to `isInternal` organizations.
4. T079 — run the gate query. It is expected to return 0:
   `SELECT count(*) FROM organizations WHERE keycloak_org_id IS NOT NULL OR sso_config IS NOT NULL;`
5. T080–T084 — delete `keycloak-admin.service.ts`, close the window, `pg_dump`, apply `0021`, and
   confirm `grep -rn "keycloakSub\|upsertOrgIdentityProvider" apps libs --include="*.ts"` returns zero.

### Two pre-existing defects this feature deliberately does NOT fix

Both are recorded here rather than silently inherited.

- **`dev`'s `DATABASE_URL` is a Postgres superuser**, and Postgres exempts superusers from row-level
  security. RLS is therefore **inert on the only live environment**. Feature 043 works around this
  correctly — every isolation guarantee is an application-layer one, and the battery runs with RLS
  explicitly disabled to prove it — but the underlying gap is real and belongs to whoever owns
  `deploy/aws`. The fix is to point `dev` at the `landfall_app` role. *Technical, small, not 043's.*
- **Three tenant-unfiltered queries in `apps/core-api/src/incidents/incidents.service.ts`.** They
  would leak under a pinned session too. 043 does not widen them — the org pin is asserted at the
  guard, *before* those queries run — but it does not close them either. *Technical.*

### Verified on `dev` against a real external IdP: NOT done (T088)

Slices 1–5 have been verified locally (unit suites, the 12-case isolation battery, and the full
52-suite core-api integration run). They have **not** been exercised against a real Okta or Entra ID
tenant. That matters more than it sounds: Google's static issuer, Entra's `v2.0` issuer suffix and
Okta's org-vs-custom authorization servers are exactly the quirks a local stand-in provider cannot
surface. *Process — someone must create a developer tenant and click through it.*
