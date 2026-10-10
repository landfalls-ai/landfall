# Cost guardrails before opening the product

Status: built, not deployed. Branch `cost-guardrails-before-opening`. Written 2026-10-10.

## Why

The ad test (`specs/20261006-landing-review/ad-test/`) will send strangers to self-serve signup. Today
nothing in the code limits what one organization can spend on the shared Bedrock account. There is no
per-organization or per-user quota, no usage metering, no kill switch for model calls, and signup does
not verify an email. A bot that registers, creates an organization and opens incidents could run up a
bill and, because the Haiku 4.5 quota (about 10 requests a minute) is shared by every tenant, could also
starve every paying customer's investigations.

The goal is to make that impossible before signups open, without changing what a normal user sees.

## Out of scope (standing directive)

No billing or payment-gateway work. Every limit is a uniform free-tier limit: no plan lookup, no Stripe,
no card on file, no paid tier gating, no overage. The entitlements library is not touched.

## Requirements

### Layer 1: metering

- **FR-001** Every model call made on an organization's behalf is recorded in a tenant-scoped usage
  ledger: organization, incident, run, kind, model id, input tokens, output tokens, outcome, time.
- **FR-002** The kinds are `diagnosis`, `chat`, `learning`, `architecture_ingest` and `embedding`. Widget
  codegen is deterministic code, not a model call; the model's choice of widget is part of the diagnosis
  or chat run, so its tokens are already in that run's row.
- **FR-003** A row is written when a call is reserved and updated when it finishes, so a crash cannot
  lose the fact that the call happened and a concurrent caller sees it.

### Layer 2: caps

- **FR-004** Per organization, in a rolling 24 hours: diagnosis runs, chat replies, learning passes,
  architecture ingests, embedding calls, incidents created, widget builds, invitations sent.
- **FR-005** Per incident: diagnosis runs, plus a cooldown between two runs.
- **FR-006** Per organization, in total: artifact count and artifact bytes.
- **FR-007** Per user: organizations owned.
- **FR-008** The agent has a budget per run: model calls, tool calls, and input tokens per model call.
- **FR-009** A refusal says what was refused and why, in words a person can act on, with HTTP 429 (403
  for an unverified email, 503 for the kill switch). It is audited. It never loses incident intake:
  an incident opened by a webhook is still opened, and the room says AI is paused.

### Layer 3: platform protection

- **FR-010** A global kill switch (`AI_ENABLED`). Off stops every model call and nothing else.
- **FR-011** A per-organization disable flag (`organizations.ai_disabled_at`), set by an operator.
- **FR-012** A fair-share limiter on Bedrock requests per minute: a global budget, and a per-organization
  maximum, so one organization cannot use the shared quota. It waits briefly, then refuses.

### Layer 4: signup protection

- **FR-013** Email verification: a token emailed at registration, a verify endpoint, a resend endpoint.
  From a configured cutover instant, an organization whose owner (or the acting user) was created after it
  and is unverified gets no model calls. Earlier accounts are grandfathered. Unset means off.
- **FR-014** Optional Cloudflare Turnstile on registration, off until a secret key is configured.
- **FR-015** A disposable-address blocklist, plus an operator-supplied list.
- **FR-016** Per-IP and per-email registration limits, on top of the existing 5 per 15 minutes per IP.

### Layer 5: infrastructure (Terraform, `deploy/aws`)

- **FR-017** Every limit is an SSM parameter defined in Terraform, with a default equal to the app's own
  default, so the app is safe with no parameters and identical with all of them.
- **FR-018** CloudWatch alarms on Bedrock throttles, invocations and tokens for the models the app
  invokes, to a dedicated email-only topic.
- **FR-019** A recurring monthly budget (notify only) and a Cost Anomaly Detection monitor. The existing
  one-time credit ceiling and its stop actions are not changed.
- **FR-020** The production budget action is MANUAL in every environment.
- **FR-021** The existing twice-daily cost report is the daily spend notification; it lists spend by
  service, so Bedrock appears in it.

### Reporting

- **FR-022** An organization admin can read that organization's usage by kind and day, with an estimated
  cost from a configurable price table, documented as an estimate to check against the Bedrock price page.
- **FR-023** A runbook says what each limit is, how to change it, and how to turn AI off.

## Success criteria

- With no new environment variable set, behavior changes only where a limit is exceeded, and the defaults
  are above any normal use.
- Each cap, the kill switch, the per-organization flag and the ledger write have a unit test that fails if
  the guard is removed.
- `terraform validate` passes in `envs/shared`, `envs/dev` and `envs/prod`, `terraform fmt` is clean.
- Nothing is applied, merged or deployed by this change.

## Assumptions and what is not verified

See `verification.md`. In short: the Bedrock quota, the CloudWatch `ModelId` dimension for a cross-region
profile, the live prod budget action state, and a real `terraform plan` against state were not checked,
because no AWS access was used.
