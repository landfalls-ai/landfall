# Contract: Buzz workflow → Landfall trigger

## Route
`POST /triggers/buzz/:slug` — guard `BuzzWebhookGuard` (pattern A, copied from
`opsgenie-webhook.guard.ts`): header `x-landfall-buzz-secret` (≤ 4096 bytes) → SHA-256 →
`resolveOrgByBuzzSecretHash(hash)` (SECURITY DEFINER function
`landfall_resolve_org_by_buzz_secret`, migration 0056; a bare `findFirst` returns nothing
under FORCE RLS). The resolved org must match `:slug`, otherwise reject. Every rejection is
`401 {"error":"unauthorized"}` with no reason, audited through `WebhookRejectionAudit`
(`BUZZ_AUDIT_SOURCE = 'buzz'`, aggregated path, `tenantId` always null). Body limit 256 KiB
(`buzz-body-limit.ts`). Response `200 { outcome: 'opened'|'attached'|'recorded'|'ignored',
incidentId?, workspaceUrl? }`. The controller never posts back to Buzz.

## Body (built by the workflow's `call_webhook` step; only fields Buzz exposes)
```json
{
  "channel_id": "uuid",
  "message_id": "64-hex event id",
  "author_pubkey": "64-hex",
  "text": "message text (≤ 8 KiB kept, rest truncated)",
  "timestamp": 1757000000,
  "emoji": "🚨 | null",
  "trigger": "message_posted | reaction_added | manual"
}
```
Unknown fields ignored. `channel_id` and `message_id` required; `text` required for
`message_posted`. There is no run id and no thread root id in Buzz's trigger variables
(research R1), so neither is expected.

## Normalization (`normalizeBuzz`)
- `title`: first line of `text` (≤ 120 chars) prefixed "Buzz: ".
- `severity`: `sev3` default; `sev2` when `text` matches `/\b(p1|sev1|outage|down)\b/i`;
  `severity.proposed` is appended as today so a human decides.
- `externalRef`: `{ system: 'buzz', id: message_id, deliveryId: contentHash(body),
  url: 'buzz://message?channel=<channel_id>&id=<message_id>' }`,
  `deliveryIdSource: 'derived'` (always), `kind: 'trigger'`.
- Extra payload `buzz: { channelId, messageId, authorPubkey, emoji }` so the Story 3 reactor
  can reply in-thread after resolving the root via `POST /query`.
- Dedup/attach: unchanged `TriggersService.decideForExternalRef` (advisory lock on
  `trigger:<tenant>:<message_id>`); a second delivery for the same message attaches or is
  recorded as a repeat, never opens a second incident (SC-006).

## Workflow YAML given to the team (docs page `/triggering/buzz`)
Saving a workflow with `call_webhook` requires owner or admin authority on the channel.
```yaml
name: "Open a Landfall war room"
trigger:
  on: reaction_added
  filter: "trigger.emoji == '🚨'"
steps:
  - id: open
    action: call_webhook
    url: "https://api.landfalls.ai/triggers/buzz/<org-slug>"
    method: POST
    headers:
      x-landfall-buzz-secret: "<secret from Settings → Integrations → Buzz>"
      content-type: "application/json"
    body:
      channel_id: "{{trigger.channel_id}}"
      message_id: "{{trigger.message_id}}"
      author_pubkey: "{{trigger.author}}"
      text: "{{trigger.text}}"
      timestamp: "{{trigger.timestamp}}"
      emoji: "{{trigger.emoji}}"
      trigger: "reaction_added"
```
Variables verified against `crates/buzz-workflow/src/executor.rs` (`trigger.text|author|
channel_id|timestamp|emoji|message_id`; unknown keys are left literal). Whether `body` is
sent as JSON or form-encoded is confirmed by the captured delivery fixture; the normalizer
accepts both.

## Local runnability
Fixture `apps/core-api/test/fixtures/buzz-workflow/reaction-added.json` (captured from a real
`call_webhook` delivery to a request bin during the deployed walkthrough, redacted) and
```bash
curl -sS -X POST "$API/triggers/buzz/$SLUG" -H "x-landfall-buzz-secret: $SECRET" \
  -H 'content-type: application/json' --data @apps/core-api/test/fixtures/buzz-workflow/reaction-added.json
```
Integration spec `trigger-buzz.integration-spec.ts` covers: valid → opened; identical body
again → attached/recorded (same `message_id`, derived delivery id); different `message_id` →
opened; bad secret → uniform 401 + aggregated audit; missing header → 401 with no DB read.
