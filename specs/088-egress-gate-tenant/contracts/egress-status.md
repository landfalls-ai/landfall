# Contract: Egress status endpoints (behavioral change only — no wire-shape change)

This feature does not add, remove, or rename any endpoint. It documents the (unchanged) contract
of the two existing endpoints this story affects the *behavior* of, and states precisely what
changes and what is guaranteed not to.

## `GET /o/:slug/oncall/egress`

Existing endpoint (feature 028), admin-gated. Response shape — **unchanged**:

```json
{
  "slackConfigured": boolean,
  "pagerDutyConfigured": boolean,
  "realEgressEnabled": boolean
}
```

### Behavioral contract (this feature)

- `slackConfigured` / `pagerDutyConfigured`: **byte-identical semantics** to today — computed the
  same way as before this feature (informational only, not consulted by the eligibility check
  described below).
- `realEgressEnabled`: **NEW derivation, guaranteed-equivalent for existing configurations.**
  - Before: `slackConfigured && explicitEnableFlag`
  - After: `hasConfiguredChatCapableProvider && explicitEnableFlag`, where
    `hasConfiguredChatCapableProvider` is true iff at least one provider declared with the
    `'chat'` capability in the integration registry has a `configured: true` connection for this
    tenant (any `connectionId`).
  - **Guarantee**: for a tenant whose only chat-capable configured provider is Slack, the two
    derivations are provably equivalent (Slack is itself always a member of the `'chat'`-capable
    set), so `realEgressEnabled` is identical before and after for every configuration that
    existed before this change (FR-010, SC-002).
  - **New behavior**: a tenant with a configured, non-Slack chat-capable provider (Teams,
    Telegram, or any future provider declaring `'chat'`) and the flag on now reports `true`
    instead of `false` (FR-001/SC-001) — this is the one intentional behavior change.

## `PUT /o/:slug/oncall/egress`

Existing endpoint (feature 028), admin-gated, audited. Request/response shape — **unchanged**:

```json
// request
{ "enabled": boolean }
// response — same EgressStatus shape as GET, computed via the same updated derivation
```

No change to the write path (`setRealEgress`) itself — only the value `getEgressStatus` (called
at the end of `setRealEgress` to build the response) derives for `realEgressEnabled`.

## Internal contract: `IntegrationsService.isRealEgress(slug)`

Existing internal method, consumed by four call sites (`comms.service.ts:61`,
`oncall.service.ts:132`/`:231`, `channel-mirror.service.ts:127`). Signature and fail-closed
`.catch(() => false)` behavior at each call site — **unchanged**. Only the value it can now
return `true` for widens exactly as described above (chat-capable, not Slack-specific).
