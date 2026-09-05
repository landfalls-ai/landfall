# Reading `specs/`

Each feature lives in `specs/<prefix>-<short-name>/` on a matching branch. A feature's own
directory is **the record of what that feature did and why** — a point-in-time artifact, not
current documentation. The code is the single source of truth. When the two disagree, the code
wins and the spec is history.

That rule is deliberate and it is not changing. What follows is how to read these directories
without being misled by it.

## The `Status:` line is unreliable before 2026-09-05

An audit on 2026-09-05 found this, across 107 spec directories:

| `Status:` recorded | Directories |
|---|---|
| Draft | 83 |
| (no status line) | 13 |
| Implemented | 5 |
| Specified — not implemented | 3 |

Nearly everything marked **Draft** is shipped and merged. The template seeded `Draft` and almost
nothing updated it afterwards. Worse, all three specs marked **"Specified — not implemented"**
turned out to be built: 047 landed in PR #182, 048 is `libs/voice/src/stream.ts`, and 051 is
recorded as DELIVERED in `NEXT-SPEC.md` a few lines away from its own spec saying otherwise. Those
three were corrected in place; the 83 Drafts were **not** mass-edited, because changing them all
would mean asserting 83 things nobody verified one at a time.

**So: do not read `Status:` as a claim about whether something is built.** Check the code, or
`git log` for the feature's merge. From 2026-09-05 the convention for new specs is:

```
Draft → Planned → Implemented (PR #N) → Superseded by <spec>
```

updated when the feature merges. The spec template carries it as a comment.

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

Sequential `NNN-` numbering is still the default in
`.specify/scripts/bash/create-new-feature.sh`, and it **races** — two workers picking `max + 1`
at the same time both win. Three collisions are already on disk, each a pair of unrelated
features sharing a number:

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
