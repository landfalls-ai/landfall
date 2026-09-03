# Quickstart: verifying suggest-only remediation and the quiet widget indicator

Work in the feature worktree:
`~/WorkSpace/landfall-worktrees/20260903-223324-suggest-only-remediation-quiet-widgets`
(dependencies already installed; `pnpm install --frozen-lockfile` if `node_modules` is missing).

## Unit and structural tests (fast)

```bash
pnpm nx run-many -t test -p warroom-ui remediation dual-track scribe diagnosis-agent core-api web
```

Expected new or changed cases: `ChatStream.filterChatEvents.test.ts` (widget and approval rows
absent, suggestion lines present), `WidgetBuildIndicator.test.tsx` (counts, singular/plural,
nothing when empty, sub-tab scoping), `messageRenderers.test.tsx` (suggestion lines, no buttons),
`libs/remediation` reducer (`applied-externally`, historical statuses), `postmortem.spec.ts`
(ledger label `applied externally`), `proposals.structural.spec.ts` (no approve/execute handler),
`demo-auto-archive` (archives on applied-externally, not on executed).

## Integration tests (Testcontainers, on demand)

```bash
pnpm nx run core-api:test:integration --testPathPattern 'remediation|dual-track|mcp-connector'
```

`remediation.integration-spec.ts`: propose → approve answers 410 and the timeline gained nothing →
execute answers 410 → applied-externally flips exactly that lane. `dual-track`: applied-externally
on the fast fix leaves the mitigation `proposed`. `mcp-connector`: pending decision reads
`suggested` / `outside-landfall`.

## Local end-to-end walkthrough

```bash
pnpm dev:up && pnpm nx serve core-api & pnpm nx serve web
pnpm nx run diagnosis-agent:local-harness -- --scenario=cache-stampede
```

Open the harness's war room in the browser and check, in order:

1. Chat: while Beacon builds, one line "Beacon is building N widgets…"; afterwards "N widgets added
   to the canvas · show"; no per-widget rows. Clicking show highlights the newest card.
2. Chat: exactly one "Beacon suggests…" line per track; no Approve, Not yet, Run now, or dry-run.
3. Canvas: the Remediation widget footer lists the fast fix and the durable fix with
   "Mark applied externally"; marking one adds a "✓ recorded that suggestion … was applied
   externally" line, the footer shows "applied externally by <you>", and the Postmortem tab's
   ledger shows `applied externally`.
4. From a terminal with the released CLI: `landfall remediation approve <id> --incident <id>`
   prints the 410 message and the timeline is unchanged.
5. Settings → Beacon: default instructions say "suggest", never "approve" or "execute".
6. Open an incident recorded before this branch (any archived demo room): it renders, its old
   approved/executed entries are absent from chat and present in the Postmortem ledger.

## On dev after merge

Repeat steps 1 to 3 and 5 on `https://app.landfalls.ai` (per the operator's standing rule, never
`dev.landfalls.ai`), then confirm `GET /o/landfall/incidents/<id>/remediation/tracks` on
`https://api-dev.landfalls.ai` shows the lane status.

## Verified

**2026-09-03, feature worktree, before the PR**

- Unit and structural: `warroom-ui` 353, `web` 137, `core-api` 1632, `remediation` 9, `dual-track`,
  `scribe` 77, `product-analytics` 176, `mcp-gateway` 294, `oncall`, `diagnosis-agent`,
  `incident-sim`, `edge-consolidation` all green; `typecheck` and `lint` green across the same
  14 projects.
- End-to-end (`apps/web/test/e2e/suggest-only.e2e.ts`, real `vite preview` bundle, API stubbed
  at the network boundary): one widget-build line and no per-widget rows; one suggestion line per
  lane; no Approve / Not yet / Run now / dry-run anywhere; the Remediation widget footer lists
  both lanes; marking one applied externally POSTs `remediation.applied-externally` with
  `sourceSeq` + `remediationId`, the chat gains the record line, the footer names who did it and
  keeps the control only for the other lane; the indicator's show button flashes the newest card.
  3/3 passed. (The pre-existing `org-memory.e2e.ts` fails on `dev` too: it clicks a Settings tab
  that was renamed to Grandbo. Not touched here.)
- Integration (Testcontainers): the four rewritten specs (`remediation`, `dual-track`,
  `mcp-connector`, `incident-lifecycle`) — result recorded in the PR description.
- The Ollama-backed harness pass (steps 1–3 and 5 above against a live local model) is folded
  into the post-merge check on `app.landfalls.ai`, where a real Beacon run already exists.
