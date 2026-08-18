# Contract: `agent.message` real-reply variant

Extends the existing `agent.message` timeline event payload (`AGENT_MESSAGE_EVENT`, `apps/core-api/src/diagnosis/reaction-events.ts:3`). No new event type — same type string, widened payload, matching this codebase's established additive-field precedent (e.g. `codeRef` added to `agent.finding` without a new event type).

## Payload shape (Zod-equivalent)

```ts
AgentMessagePayloadSchema = z.object({
  text: z.string().min(1),
  respondingTo: z.number().int().optional(), // seq of the chat.message this answers
  disclosedAsTemplated: z.boolean(),          // false for every reply this feature produces
  groundedIn: z.array(z.object({
    resource: z.string(),
    seq: z.number().int().optional(),
  })).default([]), // NEW — MUST be non-empty when disclosedAsTemplated === false
  subInvestigationId: z.string().optional(),  // NEW — present when produced inside a sub-investigation's scope (US3)
});
```

## Compatibility

- Additive only: every existing consumer that reads `text`/`disclosedAsTemplated`/`respondingTo` continues to work unchanged. `groundedIn`'s `.default([])` means an old, already-written `disclosedAsTemplated:true` event (no `groundedIn` field at all) still parses.
- `apps/core-api/src/vetting/vetting.service.ts:51,118` already treats `agent.message` generically (maps it to `chat.message`-kind for vetting purposes) — no change needed there.

## Producer-side invariant (enforced at append time, not just schema-valid)

`disclosedAsTemplated === false` ⇒ `groundedIn.length >= 1`. A real agent turn that produced no new evidence at all is a contradiction in terms for this feature (FR-006) and MUST NOT be appended with an empty `groundedIn` — that state should instead produce the FR-007 honest-failure text with `disclosedAsTemplated` still `false` but `groundedIn` may legitimately be empty in that one case (nothing was successfully looked at).
