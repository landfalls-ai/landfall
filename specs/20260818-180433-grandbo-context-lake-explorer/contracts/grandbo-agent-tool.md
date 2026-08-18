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

## Registration order (senior review S7 fix, must-fix)

`buildTools()`'s return array is destructured **positionally** by `libs/diagnosis-agent/test/tools.test.mjs`
in nine separate places (e.g. `const [, , queryMetric] = buildTools(...)`). `query_org_memory` MUST be
**appended to the end** of the returned array (after `propose_remediation`), never inserted alongside the
other read tools (`query_metric`, `discover_metrics`, `discover_log_groups`) even though that grouping would
read more naturally — inserting earlier silently shifts every later index and fails nine existing tests in a
way that looks unrelated to this change. `TOOL_NAMES` (a separate, named-not-positional array) has no such
constraint and can list it wherever reads best.

## System-prompt step (senior review M3 fix, must-fix)

`libs/diagnosis-agent/src/system-prompt.mjs` is a numbered playbook that names every existing tool explicitly
by name at its own step — a tool absent from it is, by this codebase's own established pattern, a tool the
model has no instructed reason to ever call. The original draft of this contract listed only `tools.mjs` and
its test as needing changes; `system-prompt.mjs` MUST also change, or `query_org_memory` ships technically
callable but practically unused, and Story 4's citation table stays empty — the exact failure this tool exists
to prevent (see research.md R4's "Alternatives considered" #2). Add a step, suggested placement after
telemetry investigation and before the hypothesis step: *"Before raising your hypothesis, call
`query_org_memory` to check whether this organization's own memory has relevant prior history — cite it in
your hypothesis's evidence if it's relevant, note honestly if there's nothing on record."*

Confirmed safe for existing recorded evals: `cassette.mjs` records/replays only the model's
`streamAggregated()` stream (raw events + return value) — it never inspects `SYSTEM_PROMPT` or the tool set at
replay time, so a prompt change (like a tool-set change) cannot break a previously-recorded cassette.

## Citation side effect (in `ports.orgMemory.query`, not the tool wrapper)

`diagnosis.service.ts`'s existing `ports.orgMemory.query` callback (line ~381) is extended. `DiagnosisService`
gains a new constructor-injected `OrgMemoryRepository` (available once `OrgMemoryModule` exports it — S5 fix
above; `DiagnosisModule` already imports `OrgMemoryModule`, so this is a one-line constructor addition, not a
new module-graph edge):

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
