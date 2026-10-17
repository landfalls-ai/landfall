# Verification: Routing Rules and Automatic Paging

## What ran

| Check | Result |
|---|---|
| `pnpm nx affected -t lint typecheck test --base=origin/dev --exclude=edge` | "Successfully ran targets lint, typecheck, test for 24 projects". Edge is verified by CI: in this shared checkout its CLI submodule sits at another session's commit. |
| Unit tests | comms 125, contracts 335, triggers 100, oncall 283, config 59, core-api 4136 (381 suites), org-ui oncall 98, warroom-ui 860 (src/warroom) |
| `oncall-routing.integration-spec.ts` (Testcontainers), run alone | 13 of 13 |
| Live local stack | A Datadog P1 alert tagged `service:checkout` was posted to `POST /triggers`. The incident opened and was routed by "Checkout critical" (`oncall.routing.decided` paged), followed by `oncall.resolved`, a `comms.message.drafted` page, a `comms.message.approved` by rule `routing-auto-page`, `comms.message.sent` (simulated, because real egress is off locally) and `oncall.escalation.paged` at level 1. The room shows "Paged automatically by rule 'Checkout critical'". |

The integration spec covers:
- rules CRUD and approval over HTTP;
- not approved, then paged at step 1, with a repeat that does not re-page;
- escalation following the routed policy rather than the default;
- an empty step 1 skipped and step 2 paged;
- low urgency;
- a held page released when its window opens;
- practice, self-monitoring and PagerDuty-sourced alerts excluded;
- a missed reactor caught by the backstop;
- the round limit under five concurrent ingests, with every seed event intact (no ingest failure from a seq race);
- the off switch;
- a rule edit forcing re-approval;
- a PagerDuty-sourced org routed to a PagerDuty policy: it pages by Slack or email, writes nothing to PagerDuty, and escalates.

## Defects found by the screenshots and fixed

- **Test rules wording.** "Test rules" said "pages ... now" while the server said `not-approved`. The sentence now follows the server's outcome for every case.
- **Rule names** were centered in the card headers. They are now left-aligned.
- **Severity wording** was inconsistent. It is now SEV1 to SEV4, as elsewhere in the app.
- **Contrast.** Placeholders read like entered values, and labels were too light. Both are fixed.
- **Layout.**
  - Support hours had no group border.
  - The two approval cards ran together.
  - The test result had no emphasis.
  - All three are fixed.
- **A stale escalation note** showed while that approval was valid. It now shows only when the approval is not valid.
- **The "Paged automatically" room line** was easy to miss. It now matches the other on-call system lines.

## Deliberate decisions recorded by the implementation

- **The catch-up rule is narrowed** in the comms gate: `catch-up-brief` is accepted only for its own message kinds. `routing-auto-page` is accepted only for a page to one person by email or a direct Slack handle, never a shared channel, Teams, Buzz, Telegram or the unmatched marker.
- **Backstop placement.** The backstop runs inside the escalation sweep. It covers incidents created 20 seconds to 30 minutes ago, plus held releases. It also re-applies a paged decision whose page did not land.
- **A routed chain is the routed policy alone**, with no org fallback list. Nobody to page records `failed{nobody-on-call}`.
- **Renaming a rule does not withdraw the approval.** Order, conditions, action, hours, enabling and edits to routed native policies do.

## What could not run

- **Real Slack and email delivery.** No real-egress org exists locally, so pages were simulated.
- **A live alert against production.** The first real check is an approved rule in an organization with real messaging enabled.
