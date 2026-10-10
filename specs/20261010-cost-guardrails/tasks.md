# Tasks: cost guardrails

Status key: [x] built and unit tested, [~] built, not exercised against the real service (Postgres, Redis,
Bedrock, AWS), [ ] not built.

## A. Terraform
- [x] A1 `modules/ai_guardrails`: SSM value map, email-only topic, alarms (throttles, invocations, tokens, embeddings)
- [~] A1a Alarm on the guard failing open (metric filter on the log markers); model ids wired from `module.app_instance`
- [x] A2 `modules/budget/spend-guards.tf`: monthly budget (notify only), Cost Anomaly Detection subscription
- [x] A2a The anomaly monitor is attached from an existing ARN or created only when asked (AWS allows one per account)
- [x] A3 `envs/prod` budget action `approval_model = "MANUAL"`
- [x] A4 Wire the module and merge its values into `module.secrets` in `envs/dev` and `envs/prod`
- [x] A5 `terraform fmt` clean on the touched files, `terraform validate` in shared, dev and prod
- [~] A6 Offline plan of the new modules with fake credentials, values checked with `terraform console`
- [ ] A7 A real `terraform plan` against state, and any apply: NOT run, by instruction

## B. Metering and caps
- [x] B1 `libs/ai-guardrails`: limits parsing, pure decisions, price table, usage normalisation
- [~] B2 Migrations 0074 (ledger, org switch) and 0076 (platform settings): written, not run against Postgres
- [x] B3 `AiGuardrailsService` reserve and settle, with the per-tenant advisory lock (fake transaction in tests)
- [x] B4 `AiGuardrailException`, its HTTP mapping and the `Retry-After` filter
- [x] B5 `libs/diagnosis-agent/src/budget.mjs` used by the four agent entry points, proven against a real Strands Agent
- [x] B6 Call sites: diagnosis, chat, learning, architecture ingest, embeddings
- [x] B7 Fair-share limiter, as backpressure until the run deadline
- [x] B8 Caps outside the ledger: manual incidents, widget builds, invitations, artifacts, organizations per person
- [x] B9 Queue consumer and webhook autostart tell the room when a run is refused
- [x] B10 Usage read endpoint with cost estimate
- [x] B11 Global daily run bound, runtime kill switch, fail open signal and boot check

## C. Signup protection
- [x] C1 Migration 0075 and `EmailVerificationService`, verify and resend endpoints, email template
- [x] C2 Verification enforced through `AI_REQUIRE_VERIFIED_EMAIL_SINCE`, on the organization OWNER only
- [ ] C2a The acting person is not checked (recorded gap: INV-1, no resolved user id at the call sites)
- [x] C3 Turnstile verification on register (server side, off without a key)
- [ ] C3a The Turnstile widget on the registration form (not built)
- [x] C4 Disposable-address blocklist (vendored CC0 list)
- [x] C5 Per-IP and per-email registration limits
- [~] C6 Web: the confirmation page and a resend action. Typechecked only: this repo has no DOM test renderer for pages

## D. Docs
- [x] D1 `docs/runbooks/ai-guardrails.md`
- [x] D2 `verification.md`

## E. Delivery
- [x] E1 `pnpm nx affected -t lint typecheck test --base=origin/dev` (`edge:test` fails only for the uninitialized CLI submodule)
- [x] E2 PR to `dev`, not merged
- [ ] E3 The senior design review by a more capable model (constitution v1.3.0): run on PR #2354 after the first build; its findings are in `verification.md`
