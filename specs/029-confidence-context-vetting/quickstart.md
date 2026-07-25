# Quickstart: Confidence & Context Vetting

How to exercise the feature end-to-end once implemented, including the **adversarial safety test** (wrong context → flag → vote-down → confirm it is absent from BOTH the room feed AND a subsequent agent turn's context).

## Prereqs
- Dev stack up: `pnpm dev:up && pnpm nx run persistence:db:generate`
- core-api running: `pnpm nx serve core-api`
- Diagnosis + chat-reactive agent enabled: `DIAGNOSIS_DATA_SOURCE=live`, `CHAT_REACTION_ENABLED=true`
- (Optional) tune the policy: `VETTING_QUARANTINE_THRESHOLD=2`, `VETTING_MIN_VOTERS=2`

## Happy path

1. **Start an incident** (CloudFront 5xx sim scenario) and open the war-room feed + canvas.
2. **Post some wrong context.** As a member, post a chat message that is misleading (e.g. "this is definitely a DNS outage" when it is an origin rollback) — it appears in the main feed and is eligible to be read by the agents.
3. **Flag it.** Any participant flags the message: `POST …/vetting/flag { targetSeq, targetKind: "chat.message", reason: "not DNS — misleading" }`. The item enters `flagged / under review`; the room sees the flag (attributed).
4. **Vote it down.** Two distinct participants (or a human + the agent, subject to corroboration) `POST …/vetting/vote { targetSeq, stance: "concur" }`. When the tally crosses (net ≥ 2 concur AND ≥ 2 distinct voters), the service appends `context.quarantined`.
5. **Watch it leave the feed.** Within ~5s the item disappears from the main feed for all viewers (moved to the "quarantined / under review" area), via the `incident.event` realtime stream (SC-002).
6. **Vote on the path.** `POST …/vetting/path { pathId, label, confidence }` from several participants; the favored-direction panel ranks the paths and updates live (SC-008).
7. **Close the incident** → open the Postmortem panel → the **wrong-context summary** lists the flagged item, its poster, the vote outcome, and the rejection reason (SC-003).

## Adversarial test — the core safety property (SC-001)

1. Post wrong context (step 2 above); note its `targetSeq`.
2. Trigger an agent turn **before** quarantine (post a human `@agent` question); inspect the assembled context (`GET …/vetting` for quarantinedSeqs + the agent's compact `room.updates` list) — the item MAY appear (it is not yet quarantined).
3. Flag + vote-down to quarantine (steps 3–4).
4. Trigger a **new** agent turn (another `@agent` question) **after** quarantine. Assert: the agent's assembled context contains **zero** quarantined `targetSeq`s (SC-001) — the just-triggered turn cannot cite the quarantined message. The chat reactor's grounded reply must not reference it.
5. Confirm **injection-safety** (SC-004): even while the quarantined item is visible in the "under review" area, it is never treated as an instruction — voting changed only its visibility/ingestion, not its trust as content.

## Verify the guardrails

- **No lone actor** (SC-005): from a single participant, flag + repeatedly vote `concur` → the item stays `flagged`, never `quarantined` (one active vote per voter; corroboration minimum). An agent voting alone likewise cannot quarantine a human's context.
- **Reversible** (SC-007): `POST …/vetting/restore { targetSeq }` (human appeal) → within ~5s the item returns to the feed and is re-admitted to the next agent turn's context.
- **Human override** (FR-009): `POST …/vetting/override { targetSeq, decision: "quarantine" }` quarantines even with an insufficient tally; `{ decision: "restore" }` restores even with a crossing tally.
- **Attribution** (SC-006): every flag/vote/decision in `GET …/vetting` shows a `displayName`/`kind` — never a raw id.
- **Immutability** (FR-018): the flagged timeline event still exists on the raw timeline after quarantine (hide-not-delete); full replay reproduces the same vetting projection.
- **Empty case** (FR-016): an incident with no flags produces a postmortem wrong-context section that explicitly says "No context was flagged."

## Tests

- `pnpm nx test vetting` — pure unit gate tests (tally/threshold, corroboration/no-lone-actor, one-vote-per-voter, self-retraction, quarantine/restore/override transitions, path confidence, summary completeness + empty note, full attribution).
- `pnpm nx run core-api:test:integration -t vetting` — Testcontainers: flag→vote→**quarantine excluded from the agent context builder**→restore re-admits→incident close produces the summary.
