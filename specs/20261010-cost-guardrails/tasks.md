# Tasks: cost guardrails

Status key: [x] done and tested, [~] done, not exercised live, [ ] not done.

## A. Terraform
- [x] A1 `modules/ai_guardrails`: SSM value map, email-only topic, alarms (throttles, invocations, tokens, embeddings)
- [x] A2 `modules/budget/spend-guards.tf`: monthly budget (notify only), Cost Anomaly Detection
- [x] A3 `envs/prod` budget action `approval_model = "MANUAL"`
- [x] A4 Wire the module and merge its values into `module.secrets` in `envs/dev` and `envs/prod`
- [x] A5 `terraform fmt` clean on the touched files, `terraform validate` in shared, dev and prod
- [x] A6 Offline plan of the module with fake credentials, values checked with `terraform console`

## B. Metering and caps
- [ ] B1 `libs/ai-guardrails`: limits parsing, pure decisions, price table, usage normalisation
- [ ] B2 Migration 0074: `ai_usage_events` (RLS), `organizations.ai_disabled_*`
- [ ] B3 `AiGuardrailsService` reserve and settle, with the per-tenant advisory lock
- [ ] B4 `AiGuardrailException` and its HTTP mapping
- [ ] B5 `libs/diagnosis-agent/src/budget.mjs` and its use in the four agent entry points
- [ ] B6 Call sites: diagnosis, chat, learning, architecture ingest, embeddings
- [ ] B7 Fair-share limiter
- [ ] B8 Caps outside the ledger: incidents, widget builds, invitations, artifacts, orgs per user
- [ ] B9 Queue consumer acks a refused job and records why
- [ ] B10 Usage read endpoint with cost estimate

## C. Signup protection
- [ ] C1 Migration 0075 and `EmailVerificationService`, verify and resend endpoints, email template
- [ ] C2 Verification enforced through `AI_REQUIRE_VERIFIED_EMAIL_SINCE`
- [ ] C3 Turnstile verification on register (server side, off without a key)
- [ ] C4 Disposable-address blocklist
- [ ] C5 Per-IP and per-email registration limits
- [ ] C6 Web: handle the verification link and show a resend prompt

## D. Docs
- [ ] D1 `docs/runbooks/ai-guardrails.md`
- [ ] D2 `verification.md`

## E. Delivery
- [ ] E1 `pnpm nx affected -t lint typecheck test --base=origin/dev`
- [ ] E2 PR to `dev`, not merged
