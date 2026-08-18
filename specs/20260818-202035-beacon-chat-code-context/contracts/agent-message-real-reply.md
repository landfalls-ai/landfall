# Contract: `agent.message` real-reply variant

**Revision note (2026-08-18)**: corrected after the senior design review found the original draft's payload fields (`groundedIn`, `respondingTo`) do not exist in the real schema and would have broken existing consumers. See `research.md` D1 and `data-model.md`'s Agent Turn Record section.

No new event type — same `'agent.message'` type string (`AGENT_MESSAGE_EVENT`, `apps/core-api/src/diagnosis/reaction-events.ts:3`), reusing its EXISTING fields with new reachable values, not a widened schema.

## Payload shape (as it actually exists today, `reaction-events.ts:6-13`, confirmed by direct re-read — this feature adds NO new fields)

```ts
interface AgentMessagePayload {
  text: string;
  provenance?: string[];   // what the answer draws on — a real turn populates this with genuine citations
  inReplyToSeq?: number;   // the chat.message seq this answers — already read by apps/web/src/features/warroom/answers.ts:85
  at: string;
  synthesized: boolean;         // CORRECTED (implementation-time finding): true means model-generated — real turns set this TRUE (was previously always false, template-only)
  disclosedAsTemplated: boolean; // real turns set this false; stays true on the surviving template paths (FR-007 honest-failure, FR-003 over-budget deferral)
}
```

## Compatibility

- Zero new fields. Every existing consumer (`answers.ts`'s `inReplyToSeq` reply-linking, `messageRenderers.tsx:334-348`'s `provenance` "based on: …" line, `libs/incident-sim/src/assertions/a7-templated-disclosure.ts:16`'s `synthesized`-keyed A7 assertion) continues to work unchanged, because this feature only changes which VALUES get written for `synthesized`/`disclosedAsTemplated`/`provenance` — `synthesized:false` was always a valid value in the type, simply never reachable before this feature.
- `apps/core-api/src/vetting/vetting.service.ts:51,118` already treats `agent.message` generically (maps it to `chat.message`-kind for vetting purposes, confirmed by the review) — no change needed there.

## Producer-side invariant (enforced at append time, not just schema-valid)

`synthesized === true` (a genuine turn) ⇒ `provenance.length >= 1`. The FR-007 honest-failure-message case is NOT a `synthesized:true` event at all — it is a canned system notice (`synthesized: false, disclosedAsTemplated: true`), same shape as the pre-existing template path, so it is exempt from this rule by construction, not by exception.

## A7 eval compatibility (corrected — implementation-time finding)

`libs/incident-sim/src/assertions/a7-templated-disclosure.ts` filters for `payloadOf(e).synthesized === false` (the TEMPLATE case) and requires `disclosedAsTemplated === true` on every such event — it says nothing about `synthesized:true` events, which are outside its scope entirely. This feature's real replies (`synthesized:true`) are therefore never inspected by A7 at all; what A7 continues to guard is that the SURVIVING templated paths (the FR-007 honest-failure notice, the new FR-003 over-budget deferral notice) still correctly carry `disclosedAsTemplated:true`. Implementation MUST still re-run the incident-sim suite this assertion belongs to and confirm A7 stays green — not because real replies are newly in scope for it, but to confirm the templated paths weren't accidentally broken by this rewrite.
