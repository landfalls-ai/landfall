# Contract: `query_org_memory` diagnosis-agent tool (new)

Fixes research.md R4's verified gap: `ports.orgMemory.query` exists but is never exposed to the live
Strands agent. This is the tool definition that closes it, added to `libs/diagnosis-agent/src/tools.mjs`'s
`buildTools()` return array and `TOOL_NAMES`.

## Tool definition

```js
{
  name: 'query_org_memory',
  description:
    "Look up this organization's own institutional memory (prior incidents' corroborated findings) for a " +
    'topic. Best-effort — absence or failure means nothing is on record, never an error. If you incorporate ' +
    'a returned entry into your findings or hypothesis, you are citing it: that is recorded automatically.',
  inputSchema: z.object({ topic: z.string() }),
}
```

**Input**: `{ topic: string }` — free text, same shape `ports.orgMemory.query`'s existing `topic` parameter
already accepts (`diagnosis.service.ts:381`, unchanged).

**Output** (stringified JSON, same envelope shape `query_metric`/`discover_metrics` already return to the
model): `{ entries: Array<{ subjectKey, title, summary, confidence, sourceIncidentIds }> }` — identical to
what `ports.orgMemory.query` already produces; the tool is a thin pass-through, no new shaping.

**Read-only classification**: `TOOL_NAMES`'s own inventory comment marks every entry `read` / `narrate` /
`PROPOSE-ONLY` — `query_org_memory` is `read`, alongside `query_metric`/`discover_metrics`/
`read_room_activity`. It adds zero write/execute capability to the model (Constitution V) — the citation
side-effect is written by the **port implementation** (`diagnosis.service.ts`, trusted server code), never by
the model deciding to call a second "cite" tool.

## Citation side effect (in `ports.orgMemory.query`, not the tool wrapper)

`diagnosis.service.ts`'s existing `ports.orgMemory.query` callback (line ~381) is extended:

```ts
orgMemory: {
  query: async (_c, topic) =>
    withTimeout(
      this.orgMemory.findRelevant(tenantId, topic).then(async (entries) => {
        // NEW: record a citation for every match — best-effort, never blocks or throws
        // into the agent's turn (same failure posture FR-008 already requires of the
        // read itself).
        void Promise.allSettled(
          entries.map((e) => this.orgMemoryRepo.recordCitation(tenantId, e.id, incidentId).catch(() => undefined)),
        );
        return { entries: entries.map((e) => ({ /* unchanged shaping */ })) };
      }),
      this.config.orgMemoryQueryTimeoutMs,
      { entries: [] },
    ),
},
```

The citation write is fire-and-forget relative to the tool's own response (`void Promise.allSettled(...)`,
not `await`ed before returning) — matches FR-008's existing rule that org-memory interaction must never add
perceptible latency or a new failure mode to the investigation; a citation-write failure is silently swallowed,
never surfaced to the agent or the timeline.

## Test impact (required, not optional)

`libs/diagnosis-agent/test/tools.test.mjs:44,73-74` asserts `TOOL_NAMES` — sorted equality against a hardcoded
9-element list (after this change) and against `buildTools()`'s actual output length/names. Both assertions
MUST be updated in the same change; the test is designed to fail otherwise (its own comment: "a tool... not
mirrored into TOOL_NAMES would reach the model with every assertion above [failing]" — read literally, adding
one without the other fails on purpose).
