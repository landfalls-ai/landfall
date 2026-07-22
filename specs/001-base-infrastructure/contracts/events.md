# Contract: Internal Event Distribution (NATS JetStream)

**Requirement**: FR-036 (outbox → bus), FR-028–FR-032 (event backbone), FR-042 (async messaging).

Internal service-to-service communication for domain events uses **NATS JetStream**. Committed events are published from PostgreSQL via a **transactional outbox** (write event + outbox row in one transaction; a relay publishes to NATS) to guarantee at-least-once delivery without dual-write races. Consumers are idempotent (dedupe by `tenantId+incidentId+seq` or event `id`).

## Subjects

```
landfall.events.{tenantId}.incident.{incidentId}     # per-incident domain events (timeline)
landfall.events.{tenantId}.org                        # org/membership/invitation lifecycle
landfall.events.{tenantId}.billing                    # subscription lifecycle (from Stripe webhooks)
landfall.audit                                         # audit entries (platform-wide stream)
```

JetStream streams retain events durably; consumers include **projection builders** (update read models, FR-030), the **realtime gateway** (fan-out to WebSocket rooms), and the **audit** consumer.

## Envelope

```json
{
  "id": "uuid",
  "tenantId": "uuid",
  "type": "incident.status_changed",
  "streamKey": "incident:{incidentId}",
  "seq": 42,
  "actorType": "human|system|agent",
  "actorId": "string",
  "payload": { },
  "occurredAt": "RFC3339"
}
```

## Rules

- **Ordering** per stream key is preserved (`seq` monotonic per incident); consumers process in order.
- **At-least-once + idempotent** consumers; no exactly-once assumption.
- **Tenant scoping** is carried in the subject and envelope; consumers never cross tenants.
- **Backpressure/buffering**: JetStream absorbs bursts (e.g. future alert storms) so producers are not blocked and consumers catch up (FR-042).
- **Decoupling**: the REST/write path commits to Postgres (source of truth) and the outbox; everything downstream (projections, realtime, audit) is driven asynchronously off the bus.
