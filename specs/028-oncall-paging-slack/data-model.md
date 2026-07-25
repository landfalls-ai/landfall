# Data Model: On-Call Paging + Slack Incident Room Mirror + On-Call Presence

All entities are **projections of the incident event timeline** — no new tenant-data tables. New event *types* extend the existing families (`oncall.*`, and paging reuses/extends `comms.*`). Provider secrets are **not** modeled here — they live in the feature-018 vault-backed config-store. Types live in `libs/oncall/src/types.ts`.

## Enumerations

- `OnCallRole = 'primary' | 'secondary' | 'other'`
- `ResolutionOutcome = 'resolved' | 'no-oncall' | 'lookup-failed'`
- `JoinStatus = 'not-joined' | 'joined-present' | 'joined-left'`
- `SlackReachable = 'reachable' | 'unmatched'` (whether the responder maps to a Slack account)
- Paging lifecycle reuses feature-009 `MessageStatus`: `'drafted' | 'approved' | 'sent' | 'failed'`.
- Egress mode (derived from 018 config): `'simulated'` (default) | `'real'` (creds configured + enabled).

## Entities

### OnCallResponder
A person PagerDuty reports as currently on-call for the incident's affected service. Projection of `oncall.resolved`.
| Field | Type | Notes |
|---|---|---|
| `responderId` | string | stable id (PagerDuty user id) — used for idempotency + join match |
| `displayName` | string | human name (never a raw id in any surface) |
| `email` | string? | used to match a Slack account (PII) |
| `slackHandle` | string? | resolved Slack user/DM ref when matched |
| `slackReachable` | `SlackReachable` | `unmatched` → surfaced, not silently dropped (FR-018) |
| `role` | `OnCallRole` | primary/secondary/other |
| `escalationPolicyRef` | string | source escalation policy / schedule (provenance) |
| `provenance` | `{ lookupSeq: number; query: string }` | ties the responder to the PD lookup (Principle IV) |

### OnCallResolution
Event-sourced record of one PagerDuty lookup for an incident. Projection input for `projectRoster`.
| Field | Type | Notes |
|---|---|---|
| `lookupSeq` | number | timeline seq of the `oncall.resolved` event (also the paging `resolutionSeq`) |
| `outcome` | `ResolutionOutcome` | honest `no-oncall`/`lookup-failed` never fabricated (FR-002) |
| `responders` | `OnCallResponder[]` | possibly empty |
| `at` | string(ISO) | |
| `serviceRef` | string | affected service → escalation policy mapping used |

### PagingNotification
A targeted message to one on-call responder. Reuses the feature-009 `OutboundMessage` lifecycle; adds paging-specific fields.
| Field | Type | Notes |
|---|---|---|
| `messageId` | string | 009 message id |
| `responderId` | string | target responder |
| `idempotencyKey` | string | `{incidentId}:{responderId}:{resolutionSeq}` — at-most-once per round (FR-013/SC-007) |
| `channel` | string | Slack DM target (or channel mention) for the responder |
| `incidentNotice` | string | severity/impact/entity (escaped, untrusted) |
| `dashboardUrl` | string | dedicated incident-dashboard link (from `EdgeShareService`) |
| `onboardingSnippet` | string | fixed edge-agent onboarding block (no interpolated user text) (FR-007) |
| `status` | `MessageStatus` | drafted/approved/sent/failed |
| `egressMode` | `'simulated' \| 'real'` | which adapter served the send |
| `result` | `CommsAdapterResult` | simulated-vs-real, output/error |

### ChannelMirrorState
The binding between an incident and its dedicated Slack channel + the last-mirrored status. Projection of `oncall.channel.bound` + `oncall.channel.mirrored`.
| Field | Type | Notes |
|---|---|---|
| `incidentId` | string | |
| `channelRef` | string | Slack channel id (created or bound) |
| `pinnedMessageRef` | string? | the message updated in place via `chat.update` (FR-010) |
| `lastStatusHash` | string | content hash of the last mirrored status — drives `shouldRefresh` de-dupe |
| `lastMirroredAt` | string(ISO) | |
| `frozen` | boolean | true once the incident is not OPEN (FR-010) |

### JoinState
Per on-call responder, derived by joining the roster against presence. Not persisted — computed by `joinStates(roster, presence)`.
| Field | Type | Notes |
|---|---|---|
| `responderId` | string | |
| `displayName` | string | |
| `role` | `OnCallRole` | |
| `join` | `JoinStatus` | not-joined / joined-present / joined-left |
| `initials` | string | from `initialsOf(displayName)` (edge-consolidation) |

### ProviderCredentialConfig (reference only — lives in the 018 vault/config-store)
| Field | Type | Notes |
|---|---|---|
| `tenantId` | string | per-tenant |
| `slackConfigured` | boolean | creds present in vault (secret material NOT here) |
| `pagerDutyConfigured` | boolean | |
| `realEgressEnabled` | boolean | **default false**; admin-only, audited toggle (FR-005/FR-016) |

## New event types (payloads)

All appended immutably (Principle IV), incident-scoped + tenant-isolated. Consumed by the `libs/oncall` projections and the mirror/paging services.

- **`oncall.resolved`** — `{ lookupSeq, outcome, serviceRef, responders: OnCallResponder[], query, at }`. Latest resolution wins in `projectRoster`. Records honest `no-oncall`/`lookup-failed`.
- **`oncall.channel.bound`** — `{ channelRef, created: boolean, at }`. Binds the incident to its dedicated channel.
- **`oncall.channel.mirrored`** — `{ channelRef, statusHash, pinnedMessageRef, egressMode, at }`. Records a channel status refresh (after a gated send).
- **Paging** reuses the feature-009 `comms.message.*` family (`drafted`/`approved`/`sent`/`failed`), with the payload extended by `{ kind: 'page', responderId, idempotencyKey, dashboardUrl, onboardingSnippet }`. This keeps paging inside the existing approval gate rather than inventing a parallel event family. Backward compatible — non-paging comms messages simply lack these fields.

Approval/send reuse **unchanged** 009 events + the `CommsAdapter` send-gate (`canSend`).

## Widget / status-page surface

- The status-page on-call panel and the mirrored channel status both render from `joinStates(...)` + the existing `w-status` investigation projection — one source of truth for "current status + who's engaged". The status-page panel is a normal live-canvas surface (per-viewer refresh + multi-instance fan-out come for free, exactly like `w-status`).

## State transitions

```
(incident opens / on demand)
  └─> resolve on-call (PagerDuty read via integrations adapter)
        └─> append oncall.resolved {roster | no-oncall | lookup-failed}     # latest wins; provenance
              └─> per responder, if no page for {incident,responder,resolutionSeq}:
                    draft comms.message {kind:'page', dashboardUrl, onboardingSnippet}   # 009 gate
                      └─> HUMAN approves -> comms.message.approved
                            └─> HUMAN sends -> canSend -> adapter (simulated by default | real if enabled)
                                  -> comms.message.sent | .failed
  └─> ensure dedicated channel -> append oncall.channel.bound {channelRef}

(investigation status changes, incident OPEN)
  └─> buildChannelStatus(status); if shouldRefresh(lastHash): draft gated update
        └─> approved+sent -> chat.update pinned message -> append oncall.channel.mirrored
(incident closed) -> roster frozen; channel mirror frozen (FR-010)

(presence changes) -> joinStates(roster, presence) recomputed -> status page + channel "who's joined" update
```

Guard invariants (inherited from `libs/comms` `canSend`, must hold): no send without a human approval bound to the message version; approver must be human; at-most-once; no-adapter → rejected; real adapter selected ONLY when the tenant has configured creds + enabled real egress, else the dry-run simulation adapter serves. Idempotency invariant (`libs/oncall`): at most one paging message per `{incidentId, responderId, resolutionSeq}`.
