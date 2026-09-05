# Contract: what Landfall signs and sends to a Buzz relay

Pure protocol logic lives in `libs/buzz-bridge` (no Nest, no Prisma). **Every outbound post
is a comms message**: the reactor drafts it, the standing approval approves it, and
`CommsService.send` selects `BuzzCommsAdapter` (`libs/comms/src/buzz-comms-adapter.ts`), the
one egress boundary. The adapter calls a `BuzzSendPort` (NIP-98 `POST /events`) that tests
replace with a fake. Nothing else in the codebase publishes to a relay.

## Channel string (selects the adapter, carries threading)
`buzz:<channelId>` (top-level), `buzz:<channelId>!root=<eventId>` (reply in the incident
thread), `buzz:<channelId>!root=<r>!reply=<eventId>` (reply to a specific message, used for
the trigger reply-back), `buzz:<channelId>!canvas` (canvas replace). `supports()` matches the
`buzz:` prefix; `encodeBuzzTarget()` / `parseBuzzTarget()` are the only parser.

## Authentication (NIP-98)
Every HTTP call carries `Authorization: Nostr <base64(kind 27235 event)>` with tags
`["u", <absolute url>]`, `["method", "POST"]`, `["payload", sha256(body)]`, signed with the
connection's secret key. Built with `nostr-tools/nip98` `getToken(url, 'POST', sign, true,
body)`. When the connection holds an owner attestation, the `["auth", …]` tag is added to
every signed event (research R1).

## Endpoints used
| Call | Purpose | Read/Write |
|---|---|---|
| `POST /events` | publish a signed message or canvas event | write (comms gate + egress flag) |
| `POST /query` | read a message (thread root lookup), channel messages (signals plugin), current canvas | read |
| `POST /count` | membership/health probe on `verify()` | read |

## Channel message event
```json
{
  "kind": 40002,
  "pubkey": "<bot pubkey>",
  "created_at": 1757000000,
  "tags": [
    ["h", "<channel id>"],
    ["e", "<root event id>", "", "root"],
    ["e", "<reply-to event id>", "", "reply"],
    ["auth", "<owner pubkey>", "<conditions>", "<sig>"]
  ],
  "content": "<markdown>",
  "id": "<sha256 of NIP-01 serialization>",
  "sig": "<schnorr>"
}
```
**The exact tag layout (kind 40002 vs 9, the group tag name, any Buzz-specific thread or
mention tags) is taken from the read-only capture `recordings/buzz-messages-sample.json`,
not from this sketch.** `libs/buzz-bridge/test/events.contract-spec.ts` asserts that
`buildChannelMessage()` produces the same tag names and order as a captured top-level message
and a captured reply. If the capture shows kind 9, kind 9 is used.

## Templates (`templates.ts`, `TEMPLATE_VERSION = 'v1'`)
Templated system facts only, plus admitted-claim text verbatim. Every post ends with the
war-room link. No agent-drafted prose.

| comms kind | Source event | Content |
|---|---|---|
| `buzz-root` | `incident.triggered` (any source) or `incident.opened` | `🚨 **<title>** · <SEV> · opened <time>\n<link>`; when `incident.triggered.source === 'buzz'`, sent with `!reply=<message_id>` after the thread root is resolved via `POST /query` |
| `buzz-status` | `status.changed` | `Status: <status>`; for resolved/closed values `Resolved <time>: <summary line if present>` |
| `buzz-severity` | `severity.changed` (only if an emitter exists, research R4) | `Severity <old> → <new>` |
| `buzz-ack` | `oncall.page.acknowledged` | `Acknowledged by <responder>` |
| `buzz-claim` | `claim.admitted` joined to `claim.staged` at `claimSeq` | `Admitted (<claimClass>): <statement> — confidence <confidence?> · <provenance summary>` |
| `buzz-retraction` | `claim.demoted`, `claim.withdrawn` | `Retracted: <statement>` |
| `buzz-canvas` | `dashboard.version.created`, `widget.pinned`, `widget.unpinned` (debounced 30 s) | the canvas document below |

Staged or contested claims are never posted.

## Canvas document
`buzz canvas` semantics: whole-document replace. The adapter reads the current document
(kind 40100 for the channel via `POST /query`), replaces only the block between
`<!-- landfall:start -->` and `<!-- landfall:end -->` (appending the block when absent), and
publishes the whole document:

```markdown
<!-- landfall:start -->
## Landfall · <incident title> (<SEV>, <status>)
_Updated <time> · [Open the live canvas](<war room link>#canvas)_

- **<widget title>** · <status> · <headline value> · <window>
<!-- landfall:end -->
```
`renderCanvasMarkdown(widgets)` is deterministic (stable order by canvas position, then id)
so an unchanged dashboard yields a byte-identical block and no comms draft (`payloadHash` on
the `canvas` `BuzzDelivery` row). Several open incidents: one section per incident, most
recent first, capped at 5.

## Egress gate and dry run
`CommsService.adaptersFor(slug)` places `BuzzCommsAdapter` ahead of `SimulationCommsAdapter`
only when `isRealEgress(slug)` (widened to accept a configured Buzz connection) is true.
Otherwise the simulation adapter answers `{ok: true, simulated: true}` and the rendered
content is on the `comms.message.*` events and the `buzz.post.recorded {simulated:true}`
event, so a developer sees exactly what would have been sent.
