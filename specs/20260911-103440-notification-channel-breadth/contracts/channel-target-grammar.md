# Contract: the `email:<address>` channel-target grammar

Mirrors the doc-comment style already used for the other provider-specific channel grammars
(`libs/comms/src/telegram-comms-adapter.ts`'s `parseTelegramChannel`/`encodeTelegramUpdateTarget`,
`@landfall/buzz-bridge`'s `parseBuzzTarget`).

## Grammar

```
channel    := "email:" address
address    := <the literal recipient email address, unencoded>
```

No optional suffix (contrast Telegram's `telegram:<chatId>!msg=<messageId>` edit encoding, or
Buzz's `buzz:<channelId>[/<root>[/<reply>]][?canvas]`): email has no server-side message id an
`EmailCommsAdapter` could later reference to edit a sent message, so there is nothing to encode
beyond the address itself.

## Parsing

```ts
function parseEmailChannel(channel: string): { address: string } {
  return { address: channel.startsWith('email:') ? channel.slice('email:'.length) : '' };
}
```

An empty or malformed `address` (checked with the same shape `apps/core-api/src/mail/mail-transport.port.ts`'s
`ADDRESS_SHAPE`/`assertWellFormedAddress` already define — duplicated verbatim as a small pure
regex inside `libs/comms`, since `libs/comms` must not import an `apps/core-api` file; duplicating
one short regex is preferable to adding an app→lib dependency) is a recorded send failure
(`{ ok: false, error }`) from `EmailCommsAdapter.send()` itself, never a thrown exception and never
a silent no-op. Separately, and later in the same send: `MailTransport.send()` (bound as this
adapter's `EmailSendPort`, research.md Design Review Finding M2) performs its OWN well-formedness
check via the real `assertWellFormedAddress` and throws `MailTransportRejectedError` if it
disagrees — belt-and-suspenders, not a contradiction: the adapter's own pre-check catches the
common case cheaply (no template render, no transport call for an obviously-empty address), and
the transport's check is the authoritative one for any edge case where the two regexes might ever
drift, since duplication is exactly the risk this file's own note above accepts as the smaller
cost.

## Producing an `email:` channel

The only producer added by this feature is `libs/oncall/src/paging.ts`'s `buildPagingNotification()`
(research.md R5): `` `email:${responder.email}` `` when the responder is Slack-unreachable and
`responder.email` is truthy. `responder.email` is already a trusted, already-known contact field
(spec.md Assumptions) — this feature does not add any new email-address input surface, validation
UI, or admin-entry point; it only starts using a field that was already being read (and, before
this feature, only mis-used to fabricate a fake Slack handle — research.md Design Review Finding 1).
