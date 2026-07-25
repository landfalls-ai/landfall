# Data Model — Feature 026

Phase 1. No schema/table changes — everything is event-sourced on the existing incident timeline. New event types + the reactor's runtime shapes.

## 1. New timeline events

### `agent.message` (the agent's chat reply)
```
type: 'agent.message'
actorType: 'system'   actorId: 'diagnosis-agent'   (via appendSystemEvent)
payload: {
  text: string                 // the reply, shown in chat
  provenance?: string[]         // what the answer draws on (resources/findings) — required for any claim
  inReplyToSeq?: number         // the human chat.message seq this answers
  at: string                    // ISO timestamp
}
```
- NOT a `chat.message` and NOT human → never re-triggers the reactor (loop-safe, D3).
- Rendered in the web ChatStream as an agent bubble (feature-024 identity: shown as the named agent).

### `agent.reaction` (at-most-once marker)
```
type: 'agent.reaction'
actorType: 'system'   actorId: 'diagnosis-agent'
payload: { sourceSeq: number, humanActorId: string, at: string }
```
- Appended (optimistic-concurrency) BEFORE the reply. If a marker with the same `sourceSeq` already exists, the reactor skips — giving at-most-once across replicas/redelivery (D2). Purely event-sourced; no new table.

### Reused (feature 024): `w-status` upsert
`agent.widget.requested { widgetId:'w-status', widgetType:'logView', title:'Investigation status' }` (once) + `agent.widget.executed { widgetId:'w-status', type:'logView', status:'rendered', data:{lines:[…]} }` (each update). Reactions re-emit the executed event to keep it latest (upsert, no duplicate).

## 2. Reactor runtime shapes (no persistence)

```
IncidentEventEnvelope   // what the NATS handler receives (existing DomainEvent)
  { type, actorType, actorId, streamKey (incidentId), seq, payload, tenantId, ... }

ReactionDecision (pure, from reaction-policy.ts)
  shouldReact(evt, incidentStatus): boolean
    = evt.type === 'chat.message'
      && evt.actorType === 'human'
      && incidentStatus is OPEN (not closed/resolved)
      && isQuestionOrMention(String(evt.payload.text))
  isQuestionOrMention(text): boolean   // ends with '?', interrogative, or contains the agent @-mention

ReactionGuards (runtime, per incident)
  inFlight: Set<incidentId>            // one reaction at a time per incident
  debounceMs, maxPerMinute             // coalesce bursts, bound cost (D8)
```

## 3. State transitions (a single reaction)

```
human chat.message (actorType=human)              [NATS delivery]
  → shouldReact? ──no──▶ ignore
        │yes
        ▼
  append agent.reaction {sourceSeq}  ──conflict/exists──▶ skip (already handled elsewhere)
        │ ok
        ▼
  answer-from-state  ──needs fresh data?──▶ run READ-ONLY tools (feature 004 ports)
        │                                        │
        ▼                                        ▼
  append agent.message {text, provenance, inReplyToSeq}   append agent.finding / agent.hypothesis.raised (provenance)
        │                                        │  (+ agent.remediation.proposed — propose-only)
        ▼◀───────────────────────────────────────┘
  upsert w-status (latest phase/findings/hypothesis/proposed fix)
```

- **Read-only**: the reaction turn uses only the read-only data/room ports; no write/execute path is reachable.
- **Provenance**: every `agent.message` claim + every `agent.finding` carries provenance (FR-003).
- **Closed incident**: `shouldReact` returns false → no marker, no reply.

## 4. Guardrail invariants (enforced, testable)

| Invariant | Mechanism |
|---|---|
| No reply loops | react only to `chat.message` + `actorType==='human'`; agent replies are `agent.message`/system |
| At-most-once per message | event-sourced `agent.reaction {sourceSeq}` marker under optimistic concurrency + durable queue-group consumer |
| Bounded cost / no flood | per-incident in-flight lock + debounce + max-per-minute |
| Injection-safe | chat text is untrusted content; read-only + propose-only toolset; guardrails in code |
| Incident/tenant scoped | reactor keys on the event's tenant + incident; tools inherit incident scope |
| Auditable | reaction, reply, marker all event-sourced with the agent as actor |
