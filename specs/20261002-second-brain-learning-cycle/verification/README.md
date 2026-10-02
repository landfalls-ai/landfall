# Live verification, 2026-10-02 (local)

Run on an isolated local stack built from this branch: a fresh database built with
`prisma migrate deploy` (so migration `0070_second_brain_learning` ran in sequence after every earlier
one), its own NATS, core-api from the worktree, the web dev server, and a real model: local Ollama,
`qwen3-coder:30b`, with `mxbai-embed-large` for embeddings. The stack had to be isolated because other
local servers share the development database's outbox and relay events to their own bus.

## Scenario

Two incidents in one organization, each with three findings shared by a coding agent and admitted by an
administrator, then resolved. Nobody approved anything after that.

| Step | Result |
|---|---|
| Incident 1 resolved ("Checkout 5xx after a config change") | learned in 50 s on the model path: 1 lesson, 3 contributing factors, 2 resources, 1 dependency, 1 improvement, a stored review, one "learned" card in the room |
| The lesson | "A database pool size of zero crash-loops checkout-api", lens stability, filed under `service:checkout-api`, citing the admitted finding, with a reasoning sentence |
| Architecture | `checkout-api` (service) and `payments-db` (data store) created as assumed, with "checkout-api depends on payments-db", each with quoted evidence |
| Incident 2 resolved ("Checkout errors after a canary deploy") | the same lesson was corroborated in place: one entry, two incidents, three quotes; maturity Growing; no duplicate. Both resources and the dependency gained the second incident as evidence without duplicating |
| Crash recovery | the first attempt at incident 2 failed on a database constraint (below); after the constraint was fixed, the recovery sweep resumed the pass from its stored draft at its next run, with no second model call |
| Why panel | maturity, lens, reasoning, three quotes linking to their incidents, history "Learned from Acme 2" then "Supported again by Acme 3" (`live-why.png`) |
| Architecture view | assumed items dashed, selection shows the findings and reasoning (`live-arch-why.png`) |
| Room | one informational card, no buttons (`live-room.png`) |
| Postmortem | the learning review section (`live-postmortem.png`) |

## Defects found by running it, all fixed on this branch

1. Two different lessons from one incident collapsed into one entry (the second "refined" the first).
2. Lessons from findings that name no resource were filed under a per-incident subject, so no later
   incident could ever support them.
3. Nothing matched a second incident's lesson to the first's; the brain would have grown near
   duplicates. A host-side similarity match was added.
4. The local model wrote advice and topic headings as lessons; the prompt now defines a lesson as a
   falsifiable statement about the system and sends advice to recommendations.
5. **The event log rejected the new event types.** Migration 0030 put a CHECK on
   `org_memory_events.event_type`; the constraint lives only in SQL, so every unit test and every
   `db push` database accepted `memory.entry.corroborated`, and a database built from the migrations
   (which production is) refused it. Migration 0070 now widens the check, and
   `libs/org-memory/test/event-type-check.spec.ts` fails when the code can append a type the newest
   definition does not allow.
6. The model copied the prompt's example lesson word for word when the incident matched it; the
   examples now describe a made-up system.

The independent code review and its resolutions are in `../review.md`.

## Not verified here

- Production and Bedrock: nothing was deployed. The model path ran on a local model only.
- A contradiction between two incidents, and withdrawal of a finding after close, were exercised by
  unit tests, not live.
- The deterministic fallback (no model) was exercised by unit tests, not live.
- The desktop app's panel was not opened; its proxy allowlist tests pass.
