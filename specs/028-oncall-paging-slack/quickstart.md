# Quickstart: On-Call Paging + Slack Incident Room Mirror + On-Call Presence

How to exercise the feature end-to-end once implemented. Default posture is **safe simulation** — no real Slack/PagerDuty calls unless a tenant admin has configured credentials and enabled real egress.

## Prereqs
- Dev stack up: `pnpm dev:up && pnpm nx run persistence:db:generate`
- core-api running: `pnpm nx serve core-api`
- Diagnosis + reactive loop enabled (for live status): `DIAGNOSIS_DATA_SOURCE=live`, `CHAT_REACTION_ENABLED=true`
- Egress stays simulated unless you configure real providers (see "Going real" below). For a local end-to-end without real APIs, set `COMMS_WEBHOOK_URL` to the feature-016 local mock (Slack/PagerDuty-shaped) — still no real external call.

## Happy path (simulation)

1. **Open an incident** (CloudFront 5xx sim scenario) whose affected service maps to a PagerDuty escalation policy.
2. **Resolve on-call.** `POST …/oncall/resolve` → the roster appears (`GET …/oncall`) with the current primary/secondary responder(s), each with a display name and provenance to the PagerDuty query. If no one is on-call or the lookup fails, you get an honest `no-oncall`/`lookup-failed` — never a fabricated name.
3. **Draft the pages.** `POST …/oncall/page` → one draft paging notification per responder, each containing: the incident notice, a **dedicated dashboard link**, and a **paste-ready agent-onboarding snippet** (the edge-agent join block). Nothing is sent yet.
4. **Approve + send a page.** `POST …/comms/messages/:id/approve {version}` then `…/send` → with egress disabled, the send returns a clearly-labeled **simulated** result (no external call). The dashboard link opens that incident's live canvas; the snippet, pasted into a coding agent, joins the war room.
5. **Ensure the dedicated channel.** `POST …/oncall/channel/ensure` → an `oncall.channel.bound` event records the incident↔channel binding.
6. **Watch the channel auto-mirror.** As the diagnosis agent produces findings/hypotheses/proposals, the channel-mirror service drafts gated status updates; on send it refreshes the channel status **in place** (`chat.update`) within ~10s. Unchanged status does not re-post (de-duped). Close the incident → mirroring freezes at the final status.
7. **Watch the status page.** `GET …/oncall/join-states` (and the web status page) shows each on-call responder as **not-joined** until they enter the conversation, then flips to **joined-present** within ~5s; someone who leaves shows **joined-left** (distinct from never-joined).

## Going real (admin, per tenant — human-gated)

1. Open the **Integrations** page (feature 018 wizard). Configure **Slack** (bot token, scopes `chat:write`, `channels:manage`, `users:read.email`) and **PagerDuty** (API token) — secrets go to the vault, never plaintext config, never returned by any read API.
2. Run the post-configure **health check**; approve when it reports connected.
3. Explicitly **enable real egress** for the tenant (admin-only, audited). It is **off by default**.
4. Re-run the happy path — now approved pages and channel updates go to your real Slack, and on-call is read from your real PagerDuty, for **this tenant only**.

## Verify the guardrails
- `GET …/oncall` always returns a roster or an honest `no-oncall`/`lookup-failed` (SC-001) — no fabrication.
- No `comms.message.sent` with `egressMode:'real'` exists without (a) a preceding `comms.message.approved` bound to the same version AND (b) real egress enabled for the tenant (SC-004).
- With egress disabled, every send is `egressMode:'simulated'` (SC-008).
- Re-running `POST …/oncall/page` does not create a second page for an already-paged responder in the same resolution round (SC-007, idempotency key).
- No provider credential value is retrievable via any read API or present in source/plaintext config (SC-009).
- The onboarding snippet is the fixed block — no incident title/user text is interpolated (injection-safe, FR-007).
- Agent/system-authored events do not trigger a page or a channel post on their own (loop-safe, per 026).

## Tests
- `pnpm nx test oncall` — pure unit gate tests (roster projection, join-state, paging idempotency + content, channel-mirror de-dupe/freeze).
- `pnpm nx test integrations` — contract tests for the extended PagerDuty `readOnCall` + Slack `sendMessage`/`ensureIncidentChannel` operations against recorded fixtures (no real API).
- `pnpm nx run core-api:test:integration -t oncall-paging-slack` — Testcontainers: resolve on-call → draft pages (idempotent) → approve/send (simulated) → ensure channel → mirror refresh + freeze on close → join-state flips with presence.
