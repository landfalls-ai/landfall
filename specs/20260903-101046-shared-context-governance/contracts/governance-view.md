# Contract: Governance view (REST + realtime)

## `GET /o/:slug/incidents/:incidentId/governance`

Guards: `SessionAuthGuard, PoliciesGuard`, `@RequirePermission('member', {objectType:'organization', param:'slug'})`
(the same stack as `AdmissionController`, `apps/core-api/src/vetting/admission.controller.ts:46-48`).
An edge/guest principal receives the same view; pull data is member-visible by spec (FR-018 forbids
feeding it to agents, not showing it to humans).

Response `200`:
```json
{
  "status": { "inContext": 2, "waiting": 1, "removed": 0, "lastChangeAt": "…", "lastChangeSeq": 41, "gateMode": "on", "gateEnabledAt": "…", "declaredAt": "…", "stage": "converging" },
  "items": [ /* ContextItem[], see data-model §1; withdrawn items have statement "" */ ],
  "roster": [ /* RosterEntry[] */ ],
  "transitions": [ /* Transition[] ascending seq */ ],
  "headSeq": 57
}
```
- `items` are ordered: waiting first by `closenessToDecision` desc then `proposedAt` asc; then
  in-context by `entry.at` desc; then removed, rejected, withdrawn.
- Display names only. `ref` carries `seq`/`proposalId` because the vote routes need them.
- Cache key on the web: `['governance', slug, incidentId]`.

## Realtime
No new socket event. `governance` joins the `VettingCache` union (`vettingRealtime.ts:23`) and
`keyFor` (`hooks/useLiveRoom.ts:54`). `vettingCachesFor` (`vettingRealtime.ts:37-77`) maps these
type prefixes to the `governance` key in addition to their existing targets: `claim.`, `context.`,
`proposal.`, `governance.`, `edge.participant.`, `line.`, `stage.changed`, `status.changed`,
`incident.opened`.

## Votes from the widget (existing routes, reused verbatim)

| Item kind and intent | Route | Body | Notes |
|---|---|---|---|
| finding, support/oppose while waiting | `POST …/claims/:seq/position` (`admission.controller.ts:65-76`) | `{ position: 'corroborate'|'contest', reason? }` | reason optional |
| proposal, support/oppose while open | `POST …/edge/proposals/:proposalId/vote` (`edge.controller.ts:318-359`) | `{ position: 'support'|'oppose', reason? }` | `castVia` stamped `web`; human-only enforced by `assertHumanDecision` |
| any in-context item, flag | `POST …/vetting/flag` (`vetting.controller.ts:44-49`) | `{ targetSeq: anchorSeq, reason? }` | `FLAGGABLE_TYPES` widened (R2) |
| any flagged item, vote out / keep | `POST …/vetting/vote` (`vetting.controller.ts:51-56`) | `{ targetSeq, stance: 'concur'|'dissent', reason? }` | **`reason` required** when `stance==='concur'` and target type ∈ {`claim.staged`,`proposal.decided`} → `400` otherwise |
| removed item, restore | `POST …/vetting/restore` | `{ targetSeq, reason }` | human-only, unchanged |
| agent evidence on a proposal | `POST …/edge/proposals/:id/signal` | unchanged | agents only |

New client functions in `libs/warroom-ui/src/api/governance.ts`: `getGovernance`, `voteProposal`
(no proposal client exists today, `libs/warroom-ui/src/api/warroom.ts:80-138`); `voteContext`
gains `reason`.

## Awaiting-decision items in the agent brief
`GET …/edge/context/frame` (`edge.controller.ts:119-122`) response gains
`brief.awaitingDecision: AwaitingDecisionItem[]` (data-model §9). Each item is serialized with a
literal `"notEstablished": true` and the text prefix "AWAITING DECISION" in the plain-text rendering
so no agent can read it as fact.

## Agent identity on reads (pull attribution)
`?agentInstanceId=` is accepted on `GET …/edge/context/frame` (new) and `GET …/events` (new) as it
already is on `GET …/edge/context/delta`. It is verified against the `edge.participant.joined`
grant; a read without it is a human read and records no pull.

## Request header for channel attribution
`x-landfall-client: edge-companion` on the companion's reads (`apps/edge/src/daemon/control-plane/client.ts:410-427`).
Any other value or absence records `agent-session`. The header is advisory for *labeling only*; it
grants nothing, changes no tally and feeds no guard, which is why it is acceptable where a
client-asserted vote channel is not (`edge.controller.ts:340-353`).
