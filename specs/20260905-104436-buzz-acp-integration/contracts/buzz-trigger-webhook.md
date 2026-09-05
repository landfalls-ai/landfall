# Contract: Buzz workflow → Landfall trigger

## Route
`POST /triggers/buzz/:slug` — guard `BuzzWebhookGuard` (pattern A, copied from
`opsgenie-webhook.guard.ts`): header `x-landfall-buzz-secret` (≤ 4096 bytes) → SHA-256 →
`resolveOrgByBuzzSecretHash(hash)` (SECURITY DEFINER; a bare `findFirst` returns nothing
under FORCE RLS). The resolved org must match `:slug`, otherwise reject. Every rejection is
`401 {"error":"unauthorized"}` with no reason, audited through `WebhookRejectionAudit`
(`BUZZ_AUDIT_SOURCE = 'buzz'`, aggregated path, `tenantId` always null). Body limit 256 KiB
(`buzz-body-limit.ts`). Response `200 { outcome: 'opened'|'attached'|'recorded'|'ignored',
incidentId?, workspaceUrl? }`. The controller never posts back to Buzz.

## Body (built by the workflow's `call_webhook` step)
```json
{
  "channel_id": "uuid",
  "message_id": "64-hex event id",
  "thread_root_id": "64-hex | null",
  "author_pubkey": "64-hex",
  "author_name": "string | null",
  "text": "message text (≤ 8 KiB kept, rest truncated)",
  "run_id": "workflow run id | null",
  "trigger": "message_posted | reaction_added | manual",
  "reaction": "emoji | null"
}
```
Unknown fields ignored. `channel_id` and `message_id` required; `text` required for
`message_posted`.

## Normalization (`normalizeBuzz`)
- `title`: first line of `text` (≤ 120 chars) prefixed "Buzz: ".
- `severity`: `sev3` default; `sev2` when `text` matches `/\b(p1|sev1|outage|down)\b/i`;
  `severity.proposed` is appended as today so a human decides.
- `externalRef`: `{ system: 'buzz', id: message_id, deliveryId: run_id ?? contentHash,
  url: 'buzz://message?channel=<channel_id>&id=<message_id>[&thread=<thread_root_id>]' }`,
  `deliveryIdSource: run_id ? 'provider' : 'derived'`, `kind: 'trigger'`.
- Extra payload `buzz: { channelId, threadRootId, authorPubkey, authorName }` so the
  Story 3 reactor can reply in-thread.
- Dedup/attach/replay: unchanged `TriggersService.decideForExternalRef` (advisory lock on
  `trigger:<tenant>:<message_id>`), which yields SC-006.

## Workflow YAML given to the team (docs page `/triggering/buzz`)
```yaml
name: "Open a Landfall war room"
trigger:
  on: reaction_added
  filter: "trigger.reaction == '🚨'"
steps:
  - id: open
    action: call_webhook
    url: "https://api.landfalls.ai/triggers/buzz/<org-slug>"
    headers:
      x-landfall-buzz-secret: "<secret from Settings → Integrations → Buzz>"
    body:
      channel_id: "{{trigger.channel_id}}"
      message_id: "{{trigger.message_id}}"
      thread_root_id: "{{trigger.thread_root_id}}"
      author_pubkey: "{{trigger.author}}"
      text: "{{trigger.text}}"
      run_id: "{{run.id}}"
      trigger: "reaction_added"
      reaction: "{{trigger.reaction}}"
```
**UNVERIFIED** (research R6): exact `{{…}}` variable names and whether `call_webhook`
accepts `headers`. The first trigger task verifies against Buzz's workflow spec; if custom
headers are unsupported, the documented fallback is the secret as a path segment
`POST /triggers/buzz/:slug/:secret` guarded identically (URL secrets are what Buzz's own
`/hooks/{id}` does).

## Local runnability
Fixture `apps/core-api/test/fixtures/buzz-workflow/reaction-added.json` (captured from a real
`call_webhook` delivery to a request bin during the deployed walkthrough, redacted) and
```bash
curl -sS -X POST "$API/triggers/buzz/$SLUG" -H "x-landfall-buzz-secret: $SECRET" \
  -H 'content-type: application/json' --data @apps/core-api/test/fixtures/buzz-workflow/reaction-added.json
```
Integration spec `trigger-buzz.integration-spec.ts` covers: valid → opened; replay of the
same `run_id` → ignored(replay); same `message_id` with new `run_id` → attached; bad secret
→ uniform 401 + aggregated audit; missing header → 401 with no DB read.
