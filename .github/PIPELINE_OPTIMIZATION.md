# Actions minutes: what was measured and what changed (2026-10-02)

The repository is private. The plan includes 2,000 Actions minutes a month; the organization's budget
is $25 a month with "stop usage" on, so when it is spent every job fails in five seconds with
"recent account payments have failed or your spending limit needs to be increased". That happened on
4 August, 10 August and 29 September 2026.

## Where the minutes went (3 August to 2 October 2026, 2,063 runs, about 14,500 billed minutes)

| Workflow | Trigger | Runs | Median billed min | Billed min | Share |
|---|---|---|---|---|---|
| `deploy-aws-dev.yml` | push to `dev` | 435 | 13 | 5,639 | 38.9% |
| `ci.yml` | push to `dev`/`main` | 504 | 7 | 4,422 | 30.5% |
| `ci.yml` | pull request | 739 | 3 | 2,903 | 20.0% |
| `verify-feature.yml` | push to a feature branch | 357 | 3 | 1,302 | 9.0% |
| `ci.yml` | manual (integration) | 10 | 11 | 165 | 1.1% |

Billed minutes are each job's duration rounded up, checked against the organization's billing
(12,862 estimated against 12,623 billed for 7 August to 2 October).

What the numbers say:

- **Pull requests are not the problem.** A PR cost 8.5 billed minutes before merge and about 21
  after it (a deploy plus a full re-verify). In September, 3,850 of 6,325 minutes were spent after a merge.
- **The push to `dev` re-ran every project cold** (every project, about fifty) after the PR had checked
  the affected ones. Nx's restored cache was rejected on every run ("Unrecognized Cache Artifacts").
- **Every deploy rebuilt everything:** two arm64 images, a rollout of the box, and three site builds,
  whatever the merge touched. Wall clock 5.5 minutes, 13 billed.
- **A feature-branch push with an open PR ran two workflows on the same commit** (78% of pushes).
- **Docs-only merges ran the full suite** (42 merges, 381 minutes).
- **AI volume is real but it is interactive.** Autonomous branches were 21% of PRs and 11% of
  pull request minutes over the period, almost all in early August. Of September's 146 PRs, 143
  came from interactive sessions.

## What changed in this repository

| Change | File | Expected saving a month (September baseline) |
|---|---|---|
| Push to `dev` checks what the merge changed, not everything; docs-only merges run nothing | `ci.yml` | about 1,040 to 1,400 |
| The duplicate feature-branch workflow is removed | `verify-feature.yml` (deleted) | about 910 |
| Deploy builds and deploys only the parts the merge reaches; the health check is a step, not a job | `deploy-aws-dev.yml` | about 900 to 1,400 |
| The restored Nx cache is readable: Nx 20's database cache is named after the machine, so CI uses the file cache | `ci.yml` (`NX_DB_CACHE=false`, `NX_REJECT_UNKNOWN_LOCAL_CACHE=0`) | faster re-pushes and faster full runs; not sized |
| The verify job may run 35 minutes: a cold run of everything took 14 to 20 by October and was being cancelled at 20 | `ci.yml` | none; it lets a full run finish and save the cache |
| A test that failed CI by one millisecond is fixed | `edge.service.spec.ts` | fewer wasted re-runs |

Expected (an estimate, to be checked against October's billing): from about 6,300 minutes a month
to about 2,600 to 3,500 at September's volume. That is
still above the 2,000 included, so one of the options below is needed to stop paying or stopping.

## The self-hosted runner (chosen 2026-10-03)

The operator chose the first option in the table below: jobs run on their own Mac and bill no
minutes. `verify` and every deploy job read the repository variable `CI_RUNNER`. It is set to
`landfall-mac`. The manual integration job stays on a hosted runner, because its service
containers need a Linux runner.

**Switch back to hosted runners** when the Mac is away, asleep or busy. No file changes:

```sh
gh variable delete CI_RUNNER --repo landfalls-ai/landfall        # hosted again
gh variable set CI_RUNNER --repo landfalls-ai/landfall --body landfall-mac   # the Mac again
```

A job queued for an offline self-hosted runner does not fail. It waits, for up to a day, so a
merge made while the Mac sleeps is checked and deployed when it wakes.

**What is on the Mac.** Everything lives in `~/actions-runner`:

| Path | What |
|---|---|
| `runner-1`, `runner-2`, `runner-3` | Three registered runners (`landfall-mac-1` to `-3`), so a deploy's parallel jobs and a check can run together |
| `node` | A private Node, used only until a job installs its own |
| `home-1`, `home-2`, `home-3` | The `HOME` each runner's jobs see. It holds no AWS profile, no CLI session and no git identity, so a job cannot use the operator's credentials by accident, and an action that edits dotfiles edits these |
| `pnpm-store` | The package store the three runners share |
| `toolcache` | Tools the jobs install, the shared Nx cache and the image build cache |

Each runner is a login service, `~/Library/LaunchAgents/ai.landfalls.actions-runner.N.plist`,
started through `caffeinate -s`: while a runner is loaded the Mac does not idle-sleep on AC power.
On battery, or with the lid closed and no display, it still sleeps and the jobs wait.

```sh
launchctl bootout gui/$(id -u)/ai.landfalls.actions-runner.1      # stop one (repeat for 2 and 3)
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.landfalls.actions-runner.1.plist
tail -f ~/Library/Logs/ai.landfalls.actions-runner.1/stdout.log
```

To remove a runner for good: stop it, then in its folder run `./config.sh remove` with a removal
token from the repository's runner settings, and delete the plist.

**What changes on a self-hosted runner**, decided inside the workflows by `runner.environment`:
the pnpm store, the Nx cache and the image layer cache stay on the machine and nothing is sent to
or fetched from GitHub's cache.

**Three things the first deploy from the Mac taught**, all fixed:

- Docker's sign-in to the image registry waited forever on the macOS Keychain, which cannot answer
  on a locked screen. The Keychain helper lives in `/usr/local/bin`, so that folder is not in the
  runners' path and the short-lived registry token is kept in the runner's own home.
- Three runners sharing one home shared Docker's build state, and one job removed the builder
  another job was using. Each runner has its own home (`home-1` to `home-3`); the package store is
  shared (`pnpm-store`).
- `base64 -w0 <file>` is GNU only. Shell in a workflow has to run on both systems.

**What it does not protect against.** The separate `HOME` stops accidents, not intent. A job is a
process of the operator's own user: code in a pull request could read files anywhere in that
user's account. The repository is private and every branch in it is the operator's or their
agents', which already run on this machine. If outside contributors ever get push access, move
the runners to a separate macOS user or a virtual machine first.

## Options that need the operator

| Option | Monthly cost | What it takes | Risk |
|---|---|---|---|
| A self-hosted runner on the always-on Mac (arm64, same as production) for deploy and the `dev` push | $0; GitHub postponed its per-minute charge for self-hosted runners and the billing docs still say they are free | Register a runner under a separate macOS user; label the two jobs `runs-on: self-hosted` | Workflow code runs on a machine with real credentials; the Mac must be awake |
| Ubicloud runners (drop-in `runs-on`) | about $6.50 at 7,200 minutes | Install their GitHub app, change `runs-on` | A third party sees the code; a vendor can close (BuildJet did in March 2026) |
| Blacksmith arm runners | about $10.50 at 7,200 minutes, 3,000 minutes free | Same | Same |
| Raise the budget | about $8 to $31 at list price | A setting | None; simplest |
| Local sign-off instead of PR checks: the agent runs the affected checks and posts a commit status (`gh signoff`), and the full check runs once at merge | $0 | A ruleset needs GitHub Pro or Team for a private repo; otherwise a convention | An unsigned status is a promise, not a proof |

## Should the code leave GitHub?

No, not for cost. At list price the overage is about $31 a month before these changes. The claude.ai
routines and cloud sessions this project uses clone and open pull requests on GitHub only. GitLab's
free tier has 400 minutes; Forgejo and Gitea mean running a forge; the forges built around Jujutsu
are in early access. Jujutsu itself does not support submodules, which this repository uses, and no
measured CI saving was found for it. Revisit if GitHub starts charging for self-hosted runners or
the routines can work elsewhere.

## Sources

- Runner prices and included minutes: https://docs.github.com/en/billing/reference/actions-runner-pricing ·
  https://docs.github.com/en/billing/concepts/product-billing/github-actions
- Self-hosted charge postponed: https://github.com/resources/insights/2026-pricing-changes-for-github-actions
- Budgets: https://docs.github.com/en/billing/tutorials/set-up-budgets
- Anthropic on CI load from agent-written code and test impact analysis:
  https://claude.com/blog/agentic-coding-is-straining-ci-heres-how-we-scaled-test-impact-analysis-at-anthropic
- Two-step CI and merge queues for agent PR volume: https://mergify.com/blog/merge-queues-and-ai-coding-agents
- Nx affected and cache: https://nx.dev/docs/features/ci-features/affected ·
  https://nx.dev/docs/reference/deprecated/self-hosted-cache-packages
- Drop-in runners: https://www.ubicloud.com/docs/about/pricing · https://www.blacksmith.sh/pricing ·
  https://runs-on.com/pricing/ · https://buildjet.com/for-github-actions/blog/we-are-shutting-down
- Local sign-off: https://github.com/basecamp/gh-signoff
- Claude cloud sessions need GitHub: https://code.claude.com/docs/en/claude-code-on-the-web
- Forges: https://about.gitlab.com/pricing/ · https://forgejo.org/docs/latest/user/actions/overview/ · https://tangled.org
