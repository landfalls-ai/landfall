# Quickstart

## Run the pitfall assertions locally, no infrastructure (fast loop)

```bash
pnpm nx test incident-sim
# or, once the standalone runner exists (mirrors libs/diagnosis-agent/eval.mjs):
node libs/incident-sim/eval.mjs
```

Runs all eight assertions against synthetic `HarnessRun` fixtures. No Docker, no Postgres — this is the loop for iterating on assertion logic itself.

## Run the full trigger-to-completion harness (needs Docker)

```bash
pnpm nx run-many -t test:integration --projects=core-api -- --testPathPattern=incident-lifecycle
```

Boots Postgres/Redis/NATS/OpenFGA/LocalStack via Testcontainers, fires a real trigger, spawns a real `landfall serve` process, drives it through the full lifecycle, and prints the assertion ledger:

```text
A1 corroboration gate:            PASS  (seq 51: refused, shortfall="1/2 corroborators")
A2 artifact durability:           FAIL  (500 AccessDenied — see specs/.../baseline.txt)
A3 no approval before 2nd opinion: PASS
A4 freshness-badge honesty:       PASS
A5 conclusion reconciliation:     PASS
A6 investigation adaptiveness:    PASS  (fixture: 2 erroring + 2 empty resources injected)
A7 templated-content disclosure:  PASS
A8 divergence correctness:        PASS
```

## Run the whole gate in CI (operator-triggered, not automatic)

```bash
gh workflow run ci.yml -f full=true
```

Same job that already runs the rest of the integration suite — no separate workflow to remember (FR-006).

## Verify the corroboration gate manually against a running `dev`-shaped stack

1. Open an incident, let the diagnosis agent (or an edge investigator) raise a causal hypothesis.
2. Confirm a claim now appears on the timeline automatically (no `stage_claim` call required by hand) — this is FR-017's structural guarantee, visible without reading code.
3. Attempt to approve the resulting `production-mitigation` proposal before any corroboration exists → expect a `400` naming the shortfall, both from the web control and from `landfall remediation approve <id>`.
4. Corroborate (as a second, distinct participant) → the same approval now succeeds with no `override` in the resulting event.
5. In a room with only one human and one agent, confirm the plain approve still fails, and `landfall remediation approve <id> --override "<reason>"` succeeds with an `override` field recorded and visibly distinct on the timeline.

## Verify the edge-investigator experience

1. `landfall join <share-url>` — confirm the join result already contains the brief (no second `get_brief` call needed to see current state).
2. With an admitted causal claim about subject A in the room, drive 3+ consecutive `search_context` calls about an unrelated subject B.
3. Confirm a single `[divergence]`-prefixed line appears on the next tool result, is not repeated on further off-subject calls about the same pair, and disappears (counter resets) the moment one on-subject call is made.
4. Confirm `landfall status` (or the Claude Code statusline, once registered) reflects the same divergence state within ~250ms.
