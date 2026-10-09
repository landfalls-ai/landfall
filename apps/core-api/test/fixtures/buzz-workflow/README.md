# Buzz workflow `call_webhook` fixture

`reaction-added.json` is a **placeholder** built from
`specs/20260905-104436-buzz-acp-integration/contracts/buzz-trigger-webhook.md`, using only the
trigger variables Buzz's workflow executor exposes (`channel_id`, `message_id`, `author`,
`text`, `timestamp`, `emoji`). It is replaced by a redacted capture of a real `call_webhook`
delivery in task T072 (constitution v1.4.0 item 5), which also settles whether the runner
serializes `body` as JSON or as a form — `readBuzzWebhookBody` accepts both until then.

The ids are shaped like real ones (a channel UUID, 64-hex Nostr event and pubkey ids) but are
not real; the pubkey is a public value from the operator's own Buzz Desktop.
