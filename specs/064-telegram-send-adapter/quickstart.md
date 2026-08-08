# Quickstart: Telegram Comms Adapter

## Verify locally (no real Telegram bot required)

1. Start the stack: `pnpm dev:up && pnpm nx serve core-api` (see repo `README.md`).
2. Configure a fake Telegram bot token + chat id for a test org (point at a local mock HTTP
   endpoint the same way sibling story #219's quickstart does for Teams — inject the fetch impl
   in tests, or run against a stub server locally):
   ```bash
   curl -X POST http://localhost:PORT/o/<slug>/integrations/telegram/configure \
     -H 'content-type: application/json' \
     -d '{"botToken":"test-token","chatId":"12345"}'
   ```
3. Enable real egress for the org (existing feature-028 admin endpoint):
   ```bash
   curl -X POST http://localhost:PORT/o/<slug>/integrations/egress -d '{"enabled":true}'
   ```
4. Draft and approve a message targeting Telegram:
   ```bash
   curl -X POST .../comms/draft -d '{"channel":"telegram","body":"SEV-2 on checkout-api"}'
   curl -X POST .../comms/approve -d '{"messageId":"...","version":"..."}'
   curl -X POST .../comms/send -d '{"messageId":"..."}'
   ```
5. Confirm the mock Telegram endpoint received `{"chat_id":"12345","text":"SEV-2 on
   checkout-api"}` with no `parse_mode` field, and the send response reports
   `egressMode: "real"`, `simulated: false`.

## Confirm the safe default (three cases)

- **Nothing configured**: skip step 2 entirely; repeat step 4 and confirm `egressMode:
  "simulated"`, zero calls to any Telegram endpoint.
- **Bot token only, no chat id**: configure with `{"botToken":"test-token"}` (no `chatId`);
  repeat step 4 and confirm `egressMode: "simulated"` — then call `GET
  /o/<slug>/integrations` and confirm the Telegram connection's `nonSecrets` has no `chatId` key,
  distinguishing this from "nothing configured" (SC-003).
- **Fully configured, egress off**: complete step 2 but skip step 3; repeat step 4 and confirm
  `egressMode: "simulated"`.

## Confirm plain-text delivery (no formatting injection possible)

Draft a message whose body contains Telegram Markdown/HTML-significant characters
(`*bold* _em_ \`code\` <b>html</b>`) and send it through the real path (steps 2-4); confirm the
mock Telegram endpoint's received `text` is the literal string with no `parse_mode` field present
in the request — i.e. there is no formatting engine active to have interpreted those characters.

## Run the tests

```bash
pnpm nx test comms
pnpm nx test integrations
pnpm nx run core-api:test:integration -- --testPathPattern comms
```
