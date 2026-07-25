# Contract — Edge Join (required names) & Guest Join

## Join body (name required)

`POST /o/:slug/incidents/:incidentId/edge/join`

```
JoinBody {
  agentDisplayName: string      // REQUIRED for agents — non-empty, sanitized; reject the bare "edge-agent" default
  edgeAgentLabel?: string       // optional agent-instance sub-label (distinct from the name)
}
```
- Members: `displayName` is NOT taken from the body — resolved from the verified session's `User.displayName` (never client-trusted). `agentDisplayName` still required when the joiner is an agent acting on the member's behalf.
- Agents: `agentDisplayName` required; server rejects empty/default with `400 { error: 'agent name required' }`.
- Server stamps `edge.participant.joined` with `{ humanActorId, agentInstanceId, edgeAgentLabel, kind, displayName|agentDisplayName, at }`.

## Guest join (unauthenticated redeem, gated)

`POST /o/:slug/incidents/:incidentId/edge/redeem` (existing unguarded ticket-redeem, extended)

```
RedeemBody {
  ticket: string                // the single-use share-link ticket (unchanged)
  guestDisplayName?: string     // REQUIRED when the redeemer is unauthenticated (guest path)
}
```

Behavior:
1. If the caller presents a **valid authenticated token** (member/Keycloak) → admit as that identity (ignore `guestDisplayName`); mint their normal session/edge scope.
2. Else (unauthenticated) → check `Organization.guestJoinEnabled`:
   - **OFF** → `403 { error: 'guest_join_disabled', message: 'Sign in to join this war room.' }`.
   - **ON** → require a valid `guestDisplayName` (else `400 { error: 'name_required' }`); mint a **guest edge session**: `sub=guest:<uuid>`, `aud=landfall-edge`, `edge:{slug,incidentId}`, `kind:'guest'`, capability set = join/heartbeat/contribute/presence/summary + propose (no execute, no admin, single incident). Stamp `edge.participant.joined` with `{ kind:'guest', displayName: <sanitized guestDisplayName>, ... }` and `edge.ticket.redeemed` with `{ jti, humanActorId: guest:<uuid>, kind:'guest' }` (single-use preserved via existing optimistic-concurrency consume()).

Capabilities are enforced by the unified verifier's `Principal.kind` + existing edge-scope binding; a guest token failing on any non-incident route / admin route is default-deny.

## MCP bridge (`landfall`) join tool

`join_war_room` gains a required name argument (or reads the authenticated identity):
```
join_war_room({ shareUrl?: string, name: string })   // name REQUIRED unless an authenticated token already carries a member displayName
```
- Authenticated member (OAuth token cached): no `shareUrl` needed — join directly; name comes from profile.
- Guest/agent via `shareUrl`: `name` required; passed as `guestDisplayName`/`agentDisplayName`; the bridge rejects a missing/blank name locally before calling the server (fast feedback), server re-validates.
