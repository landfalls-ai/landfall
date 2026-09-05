# Contract: what Landfall signs and sends to a Buzz relay

Implemented in `libs/buzz-bridge` (pure), used by core-api's sweep, canvas service and the
signals plugin. All network calls go through the `RelayClient` port so tests inject a fake.

## Authentication (NIP-98)
Every HTTP call carries `Authorization: Nostr <base64(kind 27235 event)>` with tags
`["u", <absolute url>]`, `["method", <POST>]`, and for bodies `["payload", sha256(body)]`,
signed with the connection's secret key, `created_at` now. Built by `nostr-tools/nip98`.

## Endpoints used
| Call | Purpose | Read/Write |
|---|---|---|
| `POST /events` | publish a signed message or canvas event | write (gated by egress) |
| `POST /query` | read channel messages / a thread (signals plugin, verify) | read |
| `POST /count` | membership/health probe on `verify()` | read |

## Channel message event
```json
{
  "kind": 40002,
  "pubkey": "<bot pubkey>",
  "created_at": 1757000000,
  "tags": [
    ["h", "<channel id>"],
    ["e", "<root event id>", "", "root"],     // present on every post after the first
    ["e", "<reply-to event id>", "", "reply"] // present when replying to a specific message
  ],
  "content": "<markdown>",
  "id": "<sha256 of NIP-01 serialization>",
  "sig": "<schnorr>"
}
```
**The exact tag layout (kind 40002 vs 9, `h` tag name, any Buzz-specific thread/mention
tags) is taken from the read-only capture `recordings/buzz-messages-sample.json`, not from
this sketch.** The contract test in `libs/buzz-bridge/test/events.contract-spec.ts` asserts
that `buildChannelMessage()` produces the same tag names and order as a captured top-level
message and a captured reply. If the capture shows kind 9, kind 9 is used.

## Templates (`templates.ts`, `TEMPLATE_VERSION = 'v1'`)
Every post ends with a war-room link line. All values are escaped; no agent prose.

| kind | Trigger event | Content |
|---|---|---|
| root | `incident.opened` | `🚨 **<title>** · <SEV> · opened <time>\n<link>` (as a reply to the triggering Buzz message when the incident came from Buzz) |
| lifecycle | `severity.changed` | `Severity <old> → <new>` |
| lifecycle | `incident.status.changed` / `status.changed` | `Status: <status>` |
| lifecycle | `oncall.page.acknowledged` | `Acknowledged by <responder>` |
| lifecycle | `incident.resolved` / `incident.closed` | `Resolved <time>: <summary line if present>` |
| claim | `claim.admitted` | `Admitted <finding \| hypothesis>: <statement> (<confidence>, by <origin>)` |

Staged, contested or withdrawn claims are never posted. A claim demoted after admission
(`claim.demoted`) posts `Retracted: <statement>`.

## Canvas document
`buzz canvas` semantics: whole-document replace. Landfall reads the current document (kind
40100 for the channel via `POST /query`), replaces only the block between
`<!-- landfall:start -->` and `<!-- landfall:end -->` (appending the block at the end when
absent), and publishes the whole document. Block content:

```markdown
<!-- landfall:start -->
## Landfall · <incident title> (<SEV>, <status>)
_Updated <time> · [Open the live canvas](<war room link>#canvas)_

- **<widget title>** · <status> · <headline value> · <window>
- …
<!-- landfall:end -->
```
`renderCanvasMarkdown(widgets)` is deterministic (stable widget order by canvas position,
then id) so unchanged dashboards produce byte-identical blocks and no republish
(`payloadHash` on the `canvas` `BuzzDelivery` row). Republish is debounced to at most one
per 30 s per incident. With several open incidents, one section per incident, most recent
first, capped at 5.

## Egress gate
`RelayClient.publish` is only invoked by the sweep when `isRealEgress && connection.active`;
otherwise the delivery is marked `simulated` and the rendered content is kept on the
`buzz.post.recorded` event so a developer sees exactly what would have been sent.
