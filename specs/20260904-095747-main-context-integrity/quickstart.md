# Quickstart: Main-Context Integrity

## 1. Environment

Local stack as in the parent feature (`pnpm dev:up`, `pnpm nx serve core-api` on PORT=3002
alongside the operator's :3001, `pnpm nx serve web`). Reactors must run in-process locally
(`BACKGROUND_ROLES` includes `reactors`) for §5 and §6. Two human accounts in one org (an admin
and a member) are needed for §2 and §3; the guest join link works for the second seat if guest
join is enabled in Settings → General.

## 2. US1 — an agent's share waits for the room

1. Mint an agent share link (Share → Share with agent). Redeem it the way the CLI does:
   `POST https://<api>/j/<code>/redeem` → token; `POST …/edge/join { edgeAgentLabel }`.
2. `POST …/edge/contributions { kind: "finding", agentInstanceId, text: "…" }` and
   `{ kind: "hypothesis", agentInstanceId, statement: "…", confidence: 0.7 }`.
3. Context tab: two waiting items, `finding · observation` and `finding · causal`, each
   "raised by <label> (agent) via <human>", the hypothesis with "stated 0.7".
4. `GET …/edge/context/frame` as a SECOND agent (another human's link): neither statement is in
   the brief. As the author's own agent: both appear under `awaitingDecision`, not established.
5. Vote as the other human: the observation enters on one corroboration; the second agent's
   next frame now carries it.
6. `{ kind: "note", contributionKind: "note", text }` stages nothing.

## 3. US2 — admin Admit, and the setting

1. As the admin, open a waiting item: "Admit" is present, disabled until a reason is typed.
   Admit → item in context; history "admitted by <admin>: <reason>"; postmortem main-context
   section says the same.
2. Settings → Governance → turn "Admins may admit items directly" off (audit view shows
   `governance.settings.changed`, setting `adminAdmit`). Reopen the item: no Admit control;
   `POST …/claims/<seq>/admit` returns 409 naming the setting.
3. As the member: never an Admit control, and the route returns 403.

## 4. US4 — self-vote, chip, connector pull

1. Propose an item and open it: vote buttons disabled, "Your vote does not count on your own
   claim…".
2. Contest someone else's claim that is nearing expiry: the chip does not count it; corroborate
   one instead: it does.
3. Read the room through the claude.ai Landfall connector (`get_brief`): the roster lists your
   agent as "Claude.ai connector · current".

## 5. US3 — postmortem headline

Close an incident with one admitted hypothesis and one unadmitted higher-confidence one: the
record's root cause is the admitted one; the other is under "Considered, not admitted" with its
reason. Close one with nothing admitted: "No root cause was established." In a report-only org
the main-context entry reasons read "gate-shadow" as on the Context tab.

## 6. US3 — Grandbo

Close the §2 incident after the observation entered: Grandbo gains exactly one entry, filed
under the service the finding named (or `incident-<id>` when none), confidence as established;
nothing for the waiting hypothesis. On first reactor start after deploy, entries extracted
from unadmitted claims before this feature show as downgraded with "never entered the main
context"; the audit view has `org-memory.backfill.completed` once per org.

## 7. US5 — declaration point

Declare an incident from the web: the Context tab's first point is "Incident declared";
`GET …/governance` `status.declaredAt` is set.

## 8. Deployed check (app.landfalls.ai)

Repeat §2 steps 1–4 and §7 in a disposable incident; §3 needs a second account.

**Walked 2026-09-04 on build `3d8d1533`** — §2 (1-4, 6), §3 step 1, §5, §6 and §7 all pass; see
`verification-deployed-2026-09-04.md` for what passed, and for the two halves that need a second
human seat and a signed-in browser and are covered by tests instead.

## 9. Tests to run

```
pnpm nx test vetting            # admittedOnly gated sources, attention relation, governance entry reason
pnpm nx test scribe             # admitted-only headline, reasons, real gate/roster
pnpm nx test org-memory         # deriveSubject, admitted-only extraction, backfill downgrade
pnpm nx test edge-consolidation
pnpm nx test core-api           # edge.service staging + dedupe, admit route/setting, incidents.create opened event, reader pulls
pnpm nx run core-api:test:integration   # admission (agent staging), governance-settings (adminAdmit), scribe, org-memory, context-pull (connector)
pnpm nx test warroom-ui && pnpm nx test web
pnpm nx run web:build && pnpm exec playwright test --config apps/web/playwright.config.ts governance
```
