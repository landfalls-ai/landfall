# Quickstart: Teams Comms Adapter

## Verify locally (no real Teams workspace required)

1. Start the stack: `pnpm dev:up && pnpm nx serve core-api` (see repo `README.md`).
2. Configure a fake Teams webhook for a test org (any local mock HTTP endpoint works — the
   existing `COMMS_WEBHOOK_URL` mock server used by `MockHttpCommsAdapter` in dev/CI is a
   convenient stand-in target):
   ```bash
   curl -X POST http://localhost:PORT/o/<slug>/integrations/teams/configure \
     -H 'content-type: application/json' \
     -d '{"webhookUrl":"http://localhost:<mock-port>/teams-webhook"}'
   ```
3. Enable real egress for the org (existing feature-028 admin endpoint):
   ```bash
   curl -X POST http://localhost:PORT/o/<slug>/integrations/egress -d '{"enabled":true}'
   ```
4. Draft and approve a message targeting Teams:
   ```bash
   curl -X POST .../comms/draft -d '{"channel":"teams","body":"SEV-2 on checkout-api"}'
   curl -X POST .../comms/approve -d '{"messageId":"...","version":"..."}'
   curl -X POST .../comms/send -d '{"messageId":"..."}'
   ```
5. Confirm the mock webhook received `{"text":"SEV-2 on checkout-api"}` and the send response
   reports `egressMode: "real"`, `simulated: false`.

## Confirm the safe default

Repeat step 4 against an org that has **not** completed steps 2–3 (no Teams configured, or real
egress off) and confirm the response reports `egressMode: "simulated"` and no HTTP call reaches
any webhook (assert on the mock server's request count).

## Confirm injection-safety

Draft a message whose body contains Teams-markdown-significant characters
(`*bold* _em_ [link](evil://x) \`code\``) and control characters; send it through the real path
(steps 2–4) and confirm the mock webhook's received `text` renders those sequences as inert,
escaped text rather than live formatting.

## Run the tests

```bash
pnpm nx test comms
pnpm nx test integrations
pnpm nx run core-api:test:integration -- --testPathPattern comms
```
