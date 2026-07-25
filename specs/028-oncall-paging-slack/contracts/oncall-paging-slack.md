# Contracts: On-Call Paging + Slack Incident Room Mirror + On-Call Presence

Five contract surfaces: (1) the pure `libs/oncall` API, (2) the extended `libs/integrations` provider operations, (3) the `libs/comms` real-Slack bridge adapter, (4) event payloads, (5) core-api HTTP. Approval/send HTTP + events are **inherited unchanged** from feature 009; provider config + secrets are **inherited unchanged** from feature 018.

## 1. `libs/oncall` public API (pure, framework-free)

```ts
// roster.ts
export function projectRoster(events: OnCallEvent[]): OnCallResolution;
//  - Folds the timeline to the LATEST oncall.resolved (latest lookup wins), returning
//    { lookupSeq, outcome, responders, serviceRef, at }.
//  - Missing/empty -> outcome:'no-oncall' with responders:[] (never fabricated) [FR-002, SC-001].
//  - Pure & total: same events -> same result; never throws on unknown event types.

// join-state.ts
export function joinStates(roster: OnCallResponder[], presence: PresenceEntry[]): JoinState[];
//  - Joins roster ⨝ presence by resolved human identity:
//    not-joined (absent from presence) | joined-present | joined-left [FR-011/FR-012].
//  - Uses displayName + initialsOf(displayName); never a raw id.

// paging.ts
export function pagingIdempotencyKey(incidentId: string, responderId: string, resolutionSeq: number): string;
export function buildPagingNotification(input: PagingInput): OutboundDraftInput;
//  - Returns a value that maps 1:1 onto feature-009 CommsService.draft() input (kind:'page'),
//    carrying incidentNotice + dashboardUrl + onboardingSnippet + idempotencyKey.
//  - MUST escape untrusted incidentNotice text; MUST NOT interpolate user text into the
//    fixed onboardingSnippet [FR-007/FR-014].

// channel-mirror.ts
export function buildChannelStatus(status: InvestigationStatus, joins: JoinState[]): string; // reuses the w-status projection shape
export function statusHash(text: string): string;
export function shouldRefresh(prevHash: string | undefined, next: string): boolean; // de-dupe [FR-010]

// events.ts
export const ONCALL_EVENT_TYPES = {
  resolved: 'oncall.resolved',
  channelBound: 'oncall.channel.bound',
  channelMirrored: 'oncall.channel.mirrored',
} as const;
export function resolvedEvent(r: OnCallResolution, at: string): BuiltEvent;
export function channelBoundEvent(channelRef: string, created: boolean, at: string): BuiltEvent;
export function channelMirroredEvent(channelRef: string, statusHash: string, pinnedMessageRef: string, egressMode: 'simulated'|'real', at: string): BuiltEvent;
```

### Invariants (unit-tested — TDD gate)

1. `projectRoster([])` → `outcome:'no-oncall'`, `responders:[]`.
2. Two `oncall.resolved` events → the later resolution wins; the earlier is retained in history for audit.
3. A `lookup-failed` resolution → `outcome:'lookup-failed'`, `responders:[]`, provenance preserved (no fabrication) [FR-002].
4. `joinStates` → a roster member absent from presence is `not-joined`; present → `joined-present`; left → `joined-left` [FR-011/FR-012].
5. A present participant who is NOT on the roster does not appear as an on-call join-state [US3 AC4].
6. `pagingIdempotencyKey` is deterministic and unique per `{incident,responder,resolutionSeq}` [FR-013/SC-007].
7. `buildPagingNotification` output contains all three elements (notice, dashboard link, onboarding snippet) [SC-003] and escapes untrusted notice text [FR-014].
8. `shouldRefresh(h, next)` is false when the content is unchanged (same hash), true otherwise [FR-010].

## 2. Extended `libs/integrations` provider operations (user-cred, contract-tested; no real API in CI)

```ts
// pagerduty-adapter.ts  (adds capability 'oncall-read')
readOnCall(config: IntegrationConfigValues, q: { escalationPolicyIds?: string[]; serviceIds?: string[] }, ctx: VerifyContext):
  Promise<{ responders: { id: string; name: string; email?: string; role: 'primary'|'secondary'|'other'; escalationPolicyRef: string }[]; outcome: 'resolved'|'no-oncall' }>;
//  - Read-only (GET /oncalls). Never writes to PagerDuty. Uses the vault-held token from config.

// slack-adapter.ts  (under capability 'chat')
lookupUserByEmail(config, email, ctx): Promise<{ userRef: string } | { unmatched: true }>;
ensureIncidentChannel(config, { incidentId, name }, ctx): Promise<{ channelRef: string; created: boolean }>;
sendMessage(config, { channelRef, text, updateRef? }, ctx): Promise<{ ok: boolean; messageRef?: string; error?: string }>;
//  - sendMessage with updateRef performs chat.update (in-place mirror refresh, FR-010).
//  - All operations require vault-held creds; descriptors NEVER expose secrets (018 invariant).
```

Contract tests use recorded fixtures; the autopilot performs no OAuth and calls no real API (018 guardrail).

## 3. `libs/comms` real-Slack bridge adapter

```ts
// slack-comms-adapter.ts — a CommsAdapter backed by SlackIntegrationAdapter
export class SlackCommsAdapter implements CommsAdapter {
  readonly id = 'slack';
  supports(channel: string): boolean; // slack DM/channel refs
  send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult>;
}
//  - Registered by CommsService ONLY when the tenant has Slack creds configured AND real egress
//    enabled; otherwise SimulationCommsAdapter (default, always registered) serves [FR-005].
//  - Tenant isolation: uses ctx.tenantId to fetch that tenant's vault config; never another's [FR-018].
```

## 4. Event payloads (appended to the incident timeline)

`oncall.resolved`:
```jsonc
{
  "lookupSeq": 12,
  "outcome": "resolved",              // or "no-oncall" | "lookup-failed"
  "serviceRef": "svc_cloudfront",
  "query": "GET /oncalls?escalation_policy_ids[]=PABC123",
  "responders": [
    { "responderId": "PUSER1", "displayName": "Dana Ops", "email": "dana@acme.example",
      "slackReachable": "reachable", "slackHandle": "U0SLACK1", "role": "primary",
      "escalationPolicyRef": "PABC123" }
  ],
  "at": "2026-07-25T12:00:00.000Z"
}
```

`oncall.channel.bound`: `{ "channelRef": "C0INC123", "created": true, "at": "..." }`

`oncall.channel.mirrored`: `{ "channelRef": "C0INC123", "statusHash": "h7f3", "pinnedMessageRef": "169..", "egressMode": "simulated", "at": "..." }`

Paging reuses `comms.message.drafted` (feature 009) with the payload extended:
```jsonc
{
  "messageId": "msg-…", "version": "v…", "channel": "U0SLACK1", "kind": "page",
  "responderId": "PUSER1", "idempotencyKey": "inc123:PUSER1:12",
  "body": "[SEV-2] CloudFront 5xx — origin. Dashboard: <url>  |  Onboard your agent: <snippet>",
  "dashboardUrl": "https://app…/o/acme/incidents/inc123",
  "onboardingSnippet": "<fixed edge-agent join block>",
  "status": "drafted", "at": "…"
}
```
Approval/send events are unchanged 009: `comms.message.approved`, `comms.message.sent`, `comms.message.failed`.

## 5. core-api HTTP (mounted under the existing incident-scoped, tenant-isolated guards)

**New (on-call + presence):**
```
POST /o/:slug/incidents/:incidentId/oncall/resolve
  -> 200 { lookupSeq, outcome, responders[] }        # runs a PagerDuty read; appends oncall.resolved
GET  /o/:slug/incidents/:incidentId/oncall
  -> 200 { outcome, responders[] }                    # projectRoster (read-only projection)
GET  /o/:slug/incidents/:incidentId/oncall/join-states
  -> 200 { items: JoinState[] }                       # joinStates(roster, presence) — for the status page
POST /o/:slug/incidents/:incidentId/oncall/page       { responderId? }
  -> 200 { drafted: [{ messageId, responderId, idempotencyKey }] }
     # drafts a paging notification per (still-unpaged) responder; idempotent per round [FR-013]
POST /o/:slug/incidents/:incidentId/oncall/channel/ensure
  -> 200 { channelRef, created }                       # ensure/bind the dedicated channel; appends oncall.channel.bound
```

**Reused unchanged from feature 009** (approval-gated send of a paging notification or a channel update):
```
POST /o/:slug/incidents/:incidentId/comms/messages/:messageId/approve   { version }
POST /o/:slug/incidents/:incidentId/comms/messages/:messageId/send
GET  /o/:slug/incidents/:incidentId/comms/messages                      (now includes kind:'page')
```

**Reused unchanged from feature 018** (admin, per-tenant): the Integrations wizard configures Slack/PagerDuty creds into the vault and enables real egress (admin-only, audited). No new credential endpoint is introduced by this feature.

## 6. Realtime / mirroring contract

- The channel mirror + status-page join panel ride the existing outbox→NATS→realtime fan-out. The `channel-mirror.service` subscribes to the same incident-event subject the chat reactor uses; on a material status change it drafts a gated update and (on send) calls Slack `chat.update` in place. Multi-instance fan-out + per-viewer refresh come for free (same mechanics as `w-status`, feature 026).
