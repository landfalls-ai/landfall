# Live verification, 2026-10-02 (local)

Run against a local stack built from this branch: core-api from the worktree, the web dev server, a
dedicated LocalStack container (`lf-practice-dev`, `127.0.0.1:4597`) and, for the second run, a fresh
database built with `prisma migrate deploy` (which exercised migration `0069_practice_runs` in sequence:
row-level security enabled and forced, the partial unique index, the three SECURITY DEFINER functions).

## Run 1: the member's path, scenario "One bad value"

| Step | Result |
|---|---|
| Incidents page shows a Demo button; the side menu has no Demo entry | pass |
| Catalog: explanation, 14 scenarios by level, 2 startable | pass |
| Start | room open and guide shown 8 s after the click |
| Ready screen: room link, "Create my link" for a coding agent, sandbox access block | pass (`live-ready.png`) |
| Room: Demo pill, guide card with briefing and five guided steps | pass (`live-room-guide.png`) |
| Sandbox from a terminal with the access block | only this run's bucket, log groups and metrics are visible |
| The real fix (`DB_POOL_MAX=0` to `20` in `web-edge/production.env`, uploaded with the AWS CLI) | hosts returned one at a time: 2, 3, 4, 5, 6 of 6 over about 3 minutes; 5xx 6.2% to 0.2% |
| Solved and debrief | `solvedAt` set, debrief shown in the guide (`live-debrief.png`) |
| End | 204; run `ended`; room archived and still marked Demo; bucket and log groups gone; the scoped connection never appeared in the organization's connection list |

Found and fixed during this run: under React StrictMode (the development build) the dialog dropped the
start result and stayed on "Starting" (`eb71fd25`).

## Run 2: a new organization, Beacon on a local model, and the leak the review found

| Step | Result |
|---|---|
| A brand-new organization with no data source starts a demo | ready in 14 s |
| Beacon (Ollama `qwen3-coder:30b`) investigates | 23 queries; CloudWatch reads against the demo's sandbox succeed through the room-scoped connection while the organization lists zero connections |
| An organization-level AWS connection is then added, and the demo is ended while Beacon is still running | after End every CloudWatch read from the room is refused (`not-configured`); none resolves to the organization's connection; the tombstone row stays scoped and unconfigured |

## Not verified here

- The hosted sandbox and production: nothing was deployed.
- The hard scenario ("Everything is red at once") through the product path. Its engine ran end to end
  against LocalStack in the backend track's smoke test (prepare, both fixes, recovery, cleanup).
- The Testcontainers integration suites were not run.
- The desktop app shows no Demo button by design; its panel was not opened.
