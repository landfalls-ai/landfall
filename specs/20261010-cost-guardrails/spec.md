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
  lose the fact that the call happened and a concurrent caller sees it. **Embeddings are the exception**:
  they are made on the retrieval hot path, so their row is written ONCE, when the call ends, and the daily
  cap is a Redis window (fail open if Redis is down). An embedding still in flight therefore has no row yet.
  Runs that never started (the claim failed, or the global cap refused them) are kept out of every count.

### Layer 2: caps

- **FR-004** Per organization, in a rolling 24 hours: diagnosis runs, chat replies, learning passes,
  architecture ingests, embedding calls, incidents created, widget builds, invitations sent.
- **FR-005** Per incident: diagnosis runs, plus a cooldown between two runs.
- **FR-006** Per organization, in a rolling 24 hours: artifact count and artifact bytes uploaded. (Both are
  soft: they are not locked across the upload, so concurrent uploads can overshoot by about (uploads in
  flight) x 5 MiB.)
- **FR-007** Per user: organizations owned. This limit is permanent, and its message says so instead of
  "try again later".
- **FR-008** The agent has a budget per run: model calls, tool calls, and input tokens per model call. A
  structured-output call (the learning pass, an architecture read) has no tool ceiling, because the SDK
  delivers its answer as a tool call. A budget stop throws a typed error from every entry point.
- **FR-008a** A global ceiling on model-calling runs per day across all organizations, so total spend has a
  bound that does not grow with the number of organizations.
- **FR-009** A refusal says what was refused and why, in words a person can act on, with HTTP 429 (403
  for an unverified email, 503 for the kill switch, the global cap or an unavailable guard) and a
  `Retry-After` header when waiting helps. It is audited. It never loses incident intake: an incident
  opened by a webhook is still opened, and the room says AI is paused (including for an investigation the
  webhook started inline).

### Layer 3: platform protection

- **FR-010** A global kill switch. `AI_ENABLED` is the boot default; a row `ai_enabled` in
  `platform_settings` overrides it at runtime within about 10 seconds with no restart, and is the emergency
  step. Off stops every model call and nothing else. The application role cannot write the row.
- **FR-011** A per-organization disable flag (`organizations.ai_disabled_at`), set by an operator.
- **FR-012** A fair-share limiter on Bedrock requests per minute: a global budget, and a per-organization
  maximum, so one organization cannot use the shared quota. A full window is backpressure: the run waits for a
  slot until its own deadline, and only a wait that would pass the deadline is a hard stop.
- **FR-012a** If the guard itself breaks, investigations and chat replies fail open WITH a marker an alarm
  watches, learning and architecture reads fail closed (they have fallbacks), and a boot check logs loudly if
  the ledger is not usable.

### Layer 4: signup protection

- **FR-013** Email verification: a token emailed at registration, a verify endpoint, a resend endpoint, and a
  resend action on the confirmation page. From a configured cutover instant, an organization whose OWNER was
  created after it and is unverified gets no model calls. Earlier accounts are grandfathered. Unset means
  off. **Only the owner is checked.** The acting person is not, and that is a recorded gap: the only lookup
  available is a session subject compared with `users.id`, the shape the repo's INV-1 spec forbids outside
  audited sites, and the call sites hold a subject string rather than a resolved user id. An organization
  with no owner is allowed (nobody to refuse; a system organization must never be locked out). Follow-up:
  pass a resolved user id from the HTTP layer into the guard; the pure decision already accepts it. A link is
  refused if the account's address changed, and a new link retires older unused ones.
- **FR-014** Optional Cloudflare Turnstile on registration, off until a secret key is configured.
- **FR-015** A disposable-address blocklist (a vendored, CC0 licensed, maintained open source list), plus an
  operator-supplied list.
- **FR-016** Per-IP and per-email registration limits, on top of the existing 5 per 15 minutes per IP.

### Layer 5: infrastructure (Terraform, `deploy/aws`)

- **FR-017** Every limit is an SSM parameter defined in Terraform, with a default equal to the app's own
  default, so the app is safe with no parameters and identical with all of them.
- **FR-018** CloudWatch alarms on Bedrock throttles, invocations and tokens for the models the app
  invokes, to a dedicated email-only topic.
- **FR-019** A recurring monthly budget (notify only) and a Cost Anomaly Detection subscription. The
  monitor is attached from an existing ARN (`existing_anomaly_monitor_arn`) or created only when asked
  (`create_anomaly_monitor`), because AWS allows one dimensional SERVICE monitor per account and the default one
  usually exists; with neither set nothing is created, so apply cannot fail on the limit. The existing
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
