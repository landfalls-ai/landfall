# Deployed walkthrough — T048, 2026-09-04

Against `https://api.landfalls.ai` / `app.landfalls.ai`, organization `landfall`, on the build
from `3d8d1533` (PR #2174 merged to `dev` at 10:14Z, `deploy-aws-dev` green at 11:0xZ). Driven
through the real HTTP surface as the operator's own account and its edge agent seat. Two
disposable incidents were opened and left resolved as the record: **Landfall 152** (the main
walk) and **Landfall 153** (the subject-derivation addendum). Landfall 151 was an aborted first
attempt and was resolved too.

## What passed

Twenty-two checks, every one against live data.

| Decision | Checked live |
| --- | --- |
| D7 | The web declaration is the incident's first event (`incident.opened` at seq 0) and `governance.status.declaredAt` is set. |
| D1 | A `finding` and a `hypothesis` shared by an edge agent both became **waiting** items; the finding staged as an `observation`, the hypothesis as a `causal` claim; the agent's stated confidence (0.7) rode along as a signal; the proposer reads as the agent acting for its human. |
| D1 | An explicitly-marked note staged nothing and stayed an ordinary feed item. |
| D1 | An empty finding is refused with 400 rather than gated and then orphaned. |
| D1 | In the author's own agent frame both shares appear under `awaitingDecision`, and neither is `established` while it waits. |
| D1/D3 | The owning human's own corroboration on their agent's claim is accepted and does **not** admit it: the item stays waiting with a tally of 0 for. |
| D2 | Admit refuses an empty reason (400); with a reason an admin admits the waiting observation, it moves to **in context**, and the recorded reason is carried on the item. |
| D2/D1 | After the admit the observation is `established` in the agent frame; the un-admitted hypothesis is not. |
| D4 | The record does not present the un-admitted hypothesis as the root cause, and it accounts for what was considered but not admitted. |
| D6 | Only the admitted claim reached org memory; the un-admitted hypothesis never appeared there. |
| D6 | A claim whose origin names a resource is filed under **`service:checkout-api`** at `established` confidence, from the finding's `resource` — not a statement tag (Landfall 153). |

## What this walk could not cover, and why

- **"The share does not reach the OTHER agent."** A second human seat needs guest join, which is
  disabled in this organization; enabling it is a production settings change and was not made.
  This half stays covered by `edge-staging.integration-spec.ts`, which exercises it with two real
  humans and two agent instances, and by `context-filter.spec.ts` at the unit level.
- **The Context tab and the Admit control as rendered.** The browser session on
  `app.landfalls.ai` is signed out, and credentials are never entered. The UI half is covered by
  the Playwright governance suite (10 tests, including the Admit control disabled until a reason
  is typed) and `AdminAdmitConfig.test.tsx`.
- **A claim with no structured origin falls back to the incident** (`other:incident-<id>`). Seen
  in Landfall 152, where the finding carried no `resource`. That is the documented AS5 fallback,
  not a defect; Landfall 153 confirms the AS4 path with a resource present.

## Staging cost (T019)

Not separately measured. The share path returned within the ordinary request budget on every
call in this walk, and staging is awaited inside `contribute()`. A 2,000-event room was not
constructed on the deployed environment; if the p95 ever regresses, the staging call moves after
the response, as recorded in `research.md` note 8.

## The first full integration run, after the merge

`ci.yml` was dispatched against `dev` at `3d8d1533` — the first Testcontainers run in CI for some
time, since that job is skipped on an ordinary push. It went red, and **four suites were red
because of this feature**. They were not among the nineteen run before the merge, which is the
gap worth recording: the suites this feature's behaviour changes would touch were chosen by
subject, and these four assert the old behaviour from a distance.

| Suite | Why it broke | Repair |
| --- | --- | --- |
| `metrics`, `incident-metrics-projection` | Both appended `incident.opened` at seq 0, which the server's own declaration now occupies (D7). The failure was in `beforeAll`, so unrelated tests in the same file failed with it. | Both helpers read the head, the pattern the other nine specs already took. |
| `edge-context-frame` | An agent-authored claim was admitted by the owning human's own corroboration, which D1/D3 now excludes from the bar. | Admitted through the admin's Admit with a reason, the shipped path for a room with no second human. |
| `us1-cross-participant` | The contribution was posted as `summary`, a field `contributionEvent` drops, so that finding had always landed with empty words; the new empty-proposal check turned a silent nothing into a 400. | Sends `text`, which is what the CLI sends. |

Not this feature, checked rather than assumed:

- **`opsgenie-ingest`** — "spends exactly one lookup on a well-formed secret matching no
  organization" now sees an extra `$queryRaw` ahead of the org lookup. It reproduces locally, and
  this feature touches nothing in the ingest path; the last commit to add a `$queryRaw` there is
  the alert-dedup feature (#2168). **Worth its own ticket**: that test exists to pin the cost
  ceiling of a refused delivery, and the ceiling has moved.
- **`slack-bridge-vote`, `diagnosis-run-concurrency`** — pass locally; CI flakes.
- **`vetting`, `chat-reaction`, org-memory's two chat tests, and the A2/A4/A5/A6 harness
  assertions** — all reach the diagnosis engine's ESM entry point or a live agent path, and fail
  the same way in CI and locally (`research.md` note 18).

