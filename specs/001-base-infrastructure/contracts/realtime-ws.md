# Contract: Realtime WebSocket

**Requirement**: FR-019–FR-021, FR-033–FR-035, SC-012.

Bidirectional realtime over **WebSocket** (NestJS Socket.IO gateway). Multi-node fan-out uses the **Redis adapter** so a client connected to any instance receives updates originating anywhere (FR-034). Backend domain events reach the gateway via NATS (see events.md).

## Connection

```
wss://landfall.app/o/{slug}/realtime
```

- **Auth**: bearer token (Keycloak) sent on the connection handshake; the connection is scoped to the token's user and the `{slug}` tenant. Unauthorized or cross-tenant connections are refused.
- **Namespaces/rooms**: one room per subscribed incident, keyed `tenant:{tenantId}:incident:{incidentId}`. A client only joins rooms in its own tenant (FR-026).

## Client → server messages

| Event | Payload | Purpose |
|---|---|---|
| `incident.subscribe` | `{ incidentId }` | Join the incident room; server replies with current state snapshot |
| `incident.unsubscribe` | `{ incidentId }` | Leave the room |
| `resync` | `{ incidentId, sinceSeq }` | Request events since `sinceSeq` after a reconnect (FR-035) |

## Server → client messages

| Event | Payload | Purpose |
|---|---|---|
| `incident.snapshot` | `{ incidentId, throughSeq, state }` | Current projected state on subscribe/resync |
| `incident.event` | `{ incidentId, seq, type, actorType, actorId, payload, occurredAt }` | A newly appended TimelineEvent, in order (FR-033) |
| `error` | `{ code, message }` | e.g. not authorized, unknown incident |

## Guarantees

- **Ordering**: `incident.event` messages for an incident are delivered in `seq` order; clients dedupe/advance by `seq`.
- **Cross-instance** (FR-034, SC-012): an event appended on instance A is delivered to subscribers on instance B within the < 2 s budget via the Redis adapter.
- **Reconnect resync** (FR-035): after a drop, the client sends `resync` with its last `seq`; the server replays missed events then resumes live, with no loss.
- **Statelessness**: no authoritative state is held in the gateway process; subscriptions/pub-sub live in Redis so any replica is interchangeable (FR-039).
