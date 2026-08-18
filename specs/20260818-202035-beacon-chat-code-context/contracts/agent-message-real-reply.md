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
  synthesized: boolean;         // additive field, both call sites already stamp it — real turns set this false
  disclosedAsTemplated: boolean; // additive field, both call sites already stamp it — real turns set this false
}
```

## Compatibility

- Zero new fields. Every existing consumer (`answers.ts`'s `inReplyToSeq` reply-linking, `messageRenderers.tsx:334-348`'s `provenance` "based on: …" line, `libs/incident-sim/src/assertions/a7-templated-disclosure.ts:16`'s `synthesized`-keyed A7 assertion) continues to work unchanged, because this feature only changes which VALUES get written for `synthesized`/`disclosedAsTemplated`/`provenance` — `synthesized:false` was always a valid value in the type, simply never reachable before this feature.
- `apps/core-api/src/vetting/vetting.service.ts:51,118` already treats `agent.message` generically (maps it to `chat.message`-kind for vetting purposes, confirmed by the review) — no change needed there.

## Producer-side invariant (enforced at append time, not just schema-valid)

`synthesized === false` (a genuine turn) ⇒ `provenance.length >= 1`, EXCEPT the FR-007 honest-failure-message case, which may legitimately have nothing to cite. A real agent turn that produced no new evidence at all but is NOT reporting failure is a contradiction for this feature (FR-006) and MUST NOT be appended that way.

## A7 eval compatibility (new consideration this correction surfaces)

`libs/incident-sim/src/assertions/a7-templated-disclosure.ts:16` is an existing regression eval assertion keyed on `synthesized === false` marking the non-templated-disclosure case. This feature is the FIRST time that value becomes reachable in production code (previously always `true`). Implementation MUST re-run the incident-sim suite this assertion belongs to and confirm A7 still passes with real `synthesized:false` events flowing through it — not assume it does because the field already existed.
