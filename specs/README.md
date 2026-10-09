# Reading `specs/`

Each feature lives in `specs/<prefix>-<short-name>/` on a matching branch. A feature's own
directory is **the record of what that feature did and why** — a point-in-time artifact, not
current documentation. The code is the single source of truth. When the two disagree, the code
wins and the spec is history.

That rule is deliberate and it is not changing. What follows is how to read these directories
without being misled by it.

## Neither `Status:` nor the task checkboxes tell you what is built

An audit on 2026-09-05 checked all 107 spec directories against the live source. Both of the
fields you would naturally trust are wrong, in opposite directions.

**What `Status:` says:**

| `Status:` recorded | Directories |
|---|---|
| Draft | 83 |
| (no status line) | 13 |
| Implemented | 5 |
| Specified — not implemented | 3 |

Nearly everything marked **Draft** is shipped and merged. The template seeded `Draft` and almost
nothing updated it afterwards. All three specs marked **"Specified — not implemented"** turned out
to be built: 047 landed in PR #182, 048 is `libs/voice/src/stream.ts`, and 051 is recorded as
DELIVERED in `NEXT-SPEC.md` a few lines from its own spec saying otherwise. Those three were
corrected in place.

**What the `tasks.md` checkboxes say:**

| Task state | Directories |
|---|---|
| Every task checked | 45 |
| Partially checked | 51 |
| No task checked | 5 |
| No `tasks.md`, or no checkboxes | 6 |

Every one of the 107 directories is merged into `dev`. The checkboxes are trustworthy at the top
end — Landfall Edge reads 214 done and 6 open, which is exactly the six managed-deployment tasks
`CLAUDE.md` says are waiting on Apple Developer enrollment. They are **not** trustworthy at the
bottom: of the five specs showing zero tasks checked, four are demonstrably shipped and nobody
ever ticked a box.

| Spec | Checkboxes | Reality, verified in source |
|---|---|---|
| `035-secured-aws-infra` | 1 of 55 | Built. `deploy/aws/modules` and `envs/dev` run production. |
| `055-page-acknowledgement` | 0 of 19 | Built. `pageAcknowledged` is in `libs/oncall/src/events.ts`. |
| `058-pd-schedules-escalation` | 0 of 21 | Built. Its schedule types span five files in `libs/oncall`. |
| `052-opsgenie-webhook-ingest` | 6 of 26 | Built. `libs/integrations/src/opsgenie-adapter.ts`. |
| `20260819-121558-platform-hardening` | 0 of 54 | **Genuinely partial.** Helmet is in `sandbox-worker`; `RedisThrottlerStorage` does not exist. |

**So: check the code, not the metadata.** The 83 Drafts were deliberately **not** mass-edited,
because a bulk rewrite would assert 83 things nobody verified one at a time, and the table above
is why that caution was warranted in both directions.

From 2026-09-05 the convention for new specs is:

```
Draft → Planned → Implemented (PR #N) → Superseded by <spec>
```

updated when the feature merges. The spec template carries it as a comment.

## Four specs were never implemented at all

These are the ones the audit could prove are not records of shipped work. Each carries a `⏳`
banner saying so. They are indistinguishable from the ~100 shipped directories around them
without opening the code, which is precisely why they are listed here.

- **`056-agent-onboarding-endpoint`** — fully planned, never built. Both its pull requests (#626,
  #714) merged spec artifacts only and touched no file under `apps/` or `libs/`. There is no
  `libs/onboarding-kit/`, no path alias, no `ONBOARDING_KIT_ENABLED`. The plan is intact and
  reviewed, so it is ready to implement, not dead. Do not mistake the pre-existing
  `apps/core-api/src/onboarding/` for it.
- **`20260825-architecture-map`**, **`20260825-architecture-auto-mapping`**,
  **`20260825-vendor-status-watch`** — a trio specified the same day that never got past
  `/speckit.specify`. Each holds `spec.md` and nothing else, and a monorepo-wide search for their
  central concepts returns nothing. The date is not the signal: `20260825-service-extraction-roadmap`
  was specified that day and shipped in PR #2008.

One more is honest about itself and needs no banner:
`20260814-150700-connector-directory-submission` already reads "documentation/planning only, no
implementation started," and its remaining work is genuinely non-engineering (branding, listing
copy, a privacy-policy URL, the vendor submission itself). See `OPEN-WORK.md`.

## Superseded specs carry a banner

A spec whose requirements now contradict shipped code gets a `⛔` banner as the first line, saying
what replaced it. The body below is left unchanged, because it is still the record of what was
built at the time. Currently bannered:

- **`007-remediation-execution`** — superseded by constitution v2.0.0. Landfall no longer executes
  or approves remediations; those routes answer 410 Gone.
- **`030-mobile-mcp-access`** — superseded by feature 042, which absorbed its code.
- **`049-cli-mcp-harness-installer`** — superseded by feature 050 (extraction to
  `landfalls-ai/landfall-cli`) and `20260822-golang-cli-rewrite` (the CLI is Go; the TypeScript
  implementation was deleted).

A `⚠️` banner means *partly* superseded — read it, then read the rest:

- **`027-dual-track-remediation`** — the two propose-only tracks are current; every approval
  requirement in it is not.
- **`034-context-confidence-fabric`** — its "the gate ships disabled by default" clarification is
  now false; `ADMISSION_GATE_ENABLED` defaults to `true`.

If you find a spec that contradicts the code, add a banner rather than editing the body. That
keeps the history intact and stops the next reader losing the same hour.

## Numbering: use `--timestamp`

Sequential `NNN-` numbering **races** — two workers picking `max + 1` at the same time both win.
`.specify/extensions/git/git-config.yml` now sets `branch_numbering: timestamp` so new features
cannot join the three collisions already on disk, each a pair of unrelated features sharing a
number:

| Number | Collision |
|---|---|
| 054 | `054-ingest-hardening` and `054-org-memory` |
| 056 | `056-agent-onboarding-endpoint` and `056-escalation-timer` |
| 081 | `081-cli-connect-aws` and `081-manager-connector-history` |

These are left as-is: renaming a directory breaks every cross-reference and both branch names.
**New features use the timestamp form** (`YYYYMMDD-HHMMSS-name`, via `--timestamp`), which cannot
collide. Every feature since 2026-08-12 already does.

## The three cross-feature files, and how stale each is

- **`OPEN-WORK.md`** — the map of what is genuinely still open, by category (process / technical /
  time-gated). Its header self-flags that the body is dated **2026-07-31**; several time-gated
  items have since cleared. Individually-dated sections added after that date are current.
- **`NEXT-SPEC.md`** — recommended follow-ups. **Substantially stale**: it stops at feature 051,
  and describes work as "merged to `main`" from before the 2026-08-05 git-flow migration, after
  which `dev` became the branch this project deploys and `main` a release branch months behind.
  Read the follow-up list, ignore the framing.
- **`.specify/autopilot/roadmap.md`** — the 001–020 autopilot backlog. A finished build log, not a
  plan; it still describes feature 004 as producing an "approval-gated proposal," which
  constitution v2.0.0 removed.

`CLAUDE.md`'s **Active plan** block is the pointer to what is being built right now.
