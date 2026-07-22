# Agent tool set (the capability-scoped interface)

The Diagnosis Agent is a Strands `Agent` whose only powers are these tools (`tool({ name, description,
inputSchema: zod, callback })`). Each callback closes over the trusted `RunContext`
(`{ tenantId, incidentId, actorId, scope, budget }`) — the model supplies only the schema fields, never
tenant/scope. All data tools are **read-only**. There is **no write tool**.

Zod schemas are illustrative (final types in `@landfall/contracts`).

## resolve_entity  (read)
Resolve the incident's affected entity + neighbors from the trigger context.
```
input:  z.object({})                     // no args — entity comes from RunContext.incidentId (trusted)
output: { entity: {kind,id}, neighbors: {kind,id,relation}[] }
```

## list_plugins  (read)
Enumerate connected data plugins + their read operations available in scope.
```
input:  z.object({})
output: { source, operations: {operation, description, params}[] }[]   // from feature-002 registry, scope-filtered
```

## query_metrics / query_logs  (read — feature-002 proxy)
Run a read-only plugin query. `source`/`operation`/`resource` are validated against `RunContext.scope`;
tenant is injected. Returns the provider's RAW payload (agent adapts).
```
input:  z.object({
          source: z.string(), operation: z.string(),
          resource: z.string(),                       // validated ∈ scope.resources
          params: z.record(z.unknown()).optional(),
        })
output: RawResult   // { source, operation, fetchedAt, raw, partial?, error? }  — DELIMITED as untrusted data
guard:  source∈scope.sources ∧ operation∈scope.operations ∧ resource∈scope.resources  → else tool error (denied)
```

## add_widget  (internal — drives feature-003)
Emit a structured widget request; the template codegen turns it into the engine's module and renders it.
```
input:  z.object({
          widgetType: z.enum(['chart','stat','table','logView','timeline']),
          title: z.string(),
          query: z.object({ source: z.string(), operation: z.string(), resource: z.string() }),
          transform: z.enum(['passthrough','clamp-negative','last-value','rate']).default('passthrough'),
          rationale: z.string(),          // → the "✦ added … from: <rationale>" caption
        })
output: { widgetId, status: 'rendered' | 'building' | 'failed', error? }   // self-debug retries a failed render
```

## post_finding  (internal — narration/timeline)
Post a finding into the conversation; MUST reference the query(ies) it rests on (provenance).
```
input:  z.object({
          text: z.string(), interpretation: z.string(),
          provenance: z.array(z.object({ source: z.string(), operation: z.string(), resource: z.string() })).min(1),
          widgetId: z.string().optional(),
        })
guard:  provenance must resolve to real prior query events → else rejected (no unsourced claims)
```

## raise_hypothesis  (internal — timeline)
```
input:  z.object({
          statement: z.string(), confidence: z.number().min(0).max(1),
          evidence: z.array(z.string()).min(1),        // refs to findings/widgets
          alternatives: z.array(z.object({ statement: z.string(), confidence: z.number() })).optional(),
        })
```

## propose_remediation  (internal — approval-gated, NO execution)
```
input:  z.object({ description: z.string(), dryRunPreview: z.string() })
output: { proposalId, status: 'proposed' }     // presented behind Approve/Deny; agent never executes
```

**Not present (by design):** any tool that mutates an external system, changes tenant/scope, approves
its own proposal, or holds credentials. The absence is the injection ceiling.
