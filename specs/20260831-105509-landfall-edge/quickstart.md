# Quickstart: building and verifying Landfall Edge locally

Written to be *run*, not read. Every section ends in a check that can fail.

**Scope**: the local dev stack only. Signed/notarized packaging and managed deployment (US5) cannot
be exercised locally at all — see §8.

---

## 0. Prerequisites

```bash
cd <repo root>
git submodule update --init external/landfall-cli   # REQUIRED — see the warning below
pnpm install
cp .env.example .env                                 # REQUIRED — see the note below
pnpm dev:up                                          # Postgres, Redis, NATS, OpenFGA, MailHog
pnpm nx run persistence:db:generate
```

**`cp .env.example .env` was missing from this list and is not optional** (found by running this
file, 2026-09-01, T216). Without it `pnpm nx serve core-api` does not start at all — it fails during
DI with `WidgetTokenService requires a non-empty signing secret (WIDGET_TOKEN_SECRET)`, before any
route exists, so every check from §2 onward is unreachable. `README.md` has always carried the step;
this file assumed it.

**Do not skip the submodule init.** In a fresh worktree `git submodule status` shows a leading `-` on
`external/landfall-cli`, which means the directory exists but is **empty** — nothing under it is
readable. FR-032 makes the unmodified CLI the Minimum tier, so any check below that involves
coexistence is meaningless without it. Also note the CLI is **Go**, not Node
(`external/landfall-cli` at pin `6d8c3ba`). *(Corrected 2026-09-01, T210: this used to add that
`EDGE_AGENT_INTEGRATION.md` and `CLAUDE.md` still described the deleted Node implementation. Both
have since been fixed — the Node/`SO_PEERCRED` reasoning, the Windows named-pipe claim and the
"CLI lives in the monorepo" line are all corrected in place.)*

Three terminals, left running:

```bash
pnpm nx serve core-api      # A: control plane, incl. the /realtime Socket.IO namespace
pnpm nx serve web           # B: the war room, for a second investigator
pnpm nx serve edge          # C: Landfall Edge (electron-vite dev; hosts the daemon in-process)
```

`nx serve edge` runs the daemon inside the Electron main process for convenience. **The panel still
speaks the real socket protocol** (`contracts/panel-daemon-ipc.md`) in both modes, so a bug that only
appears across the process boundary cannot be masked — but §6 makes you run the split for real.

---

## 1. Build and unit-verify

```bash
pnpm nx run-many -t typecheck --projects=edge,warroom-ui,edge-redaction,contracts,vetting,context-frame,scribe,core-api
pnpm nx run-many -t test      --projects=edge,warroom-ui,edge-redaction,vetting,context-frame,scribe,core-api
pnpm nx build edge
```

All clean before any manual check below is meaningful.

---

## 2. Join and see live shared context (US1, SC-001, SC-003)

Create an incident in the web app (terminal B), then generate a join link and redeem it from Edge.

```bash
# from the war room UI: "Invite an agent" → copy the /j/<code> link
# in Edge's panel: paste the link  (same single-use ticket the CLI redeems — no new credential)
```

**PASS**: the panel shows the incident summary, the full current timeline, existing line claims and
open proposals **within 5 seconds** of redeeming, with no manual query (SC-001). Ruled-out lines and
existing claims appear **above** unconfirmed hypotheses (FR-007, US1 AS5).

Now post an entry from the web app.

**PASS**: it appears in Edge's panel **within 3 seconds**, with no refresh (SC-003, FR-002).

**FAIL means** one of: the frame→delta cursor chain is not being followed
(`GET .../edge/context/frame` → `context/delta?sinceVersion=<asOfSeq>`), or the socket never
subscribed. Check `status` on the daemon socket before blaming the server — the shipped cross-instance
path is already integration-tested at <2 s (`test/integration/realtime.integration-spec.ts:110`), so a
>3 s result is almost certainly client-side.

---

## 3. Reconnection with no gaps and no duplicates (US1 AS3, FR-003)

Do **not** test this with a graceful disconnect. Kill the connection under load.

```bash
# terminal B: post 20 entries in a loop while Edge is connected
# then, mid-loop:
#   block the socket (stop core-api for ~10s, or cut the network), let entries keep landing,
#   then restore it
```

**PASS**: after reconnect the panel holds **exactly** the 20 entries, once each, in `seq` order. No
gap, no duplicate.

**FAIL means** the mirror is not tracking `lastSeq` and emitting `resync { sinceSeq }` on reconnect,
or it is not deduping by `seq`. Read `apps/web/src/features/warroom/hooks/useLiveRoom.ts` as the
specification — including that a gateway `error` must be treated as a **disconnect** (lines 89-93), or
the panel silently freezes instead of falling back to polling.

---

## 4. Offline read shows stale, never empty (US1 AS4, FR-004, SC-011)

```bash
# stop core-api entirely, then open the incident view in Edge
```

**PASS**: last known state renders, **explicitly marked stale with its age**. Not an error, not an
empty view, not a spinner (US1 AS4). `status` reports the control plane as disconnected.

Now, still offline, produce captured activity and a finding, then restore core-api.

**PASS**: everything queued publishes, exactly once each. Nothing was lost (SC-011).

**Run this against a stub publish endpoint that records idempotency keys**, so a duplicate is
*detected* rather than assumed absent. Exactly-once here is at-least-once delivery plus server-side
dedupe on the client-supplied `idempotencyKey` — **if the endpoint does not honour the key, this check
cannot pass, and the gap is server-side**.

*Updated 2026-09-01 (T216): that gap is CLOSED.* This used to end "`EdgeService.append` currently
mints its own UUID per call, which protects only the driver's internal retries". T035 threaded the
CLIENT key through — `edge.service.ts`'s `append` now takes an `idempotencyKey` and falls back to a
minted UUID only when none is supplied, and `CapturedActivitySchema` makes it required on the Edge
path. Verified end to end by `edge-contribute-idempotency.integration-spec.ts` (green against real
Testcontainers, 2026-09-01).

---

## 5. The security check most likely to be missed (Principle II)

This is not in the spec's acceptance scenarios, and it is the one that matters most.

```bash
# terminal B: flag a chat message and drive it to QUARANTINED via the vetting UI
# then, in Edge: disconnect and reconnect (forcing a resync replay)
```

**PASS**: the quarantined item is **absent** from Edge's local mirror and from anything the agent can
read.

**FAIL means** the realtime path is not applying `admittedOnly(excludeQuarantined(timeline), viewer,
opts)`. `apps/core-api/src/vetting/context-filter.ts:20` states that any new place assembling context
for an agent MUST call that composition.

*Updated 2026-09-01 (T216): `realtime/` now does.* This used to read "four call sites do and
`realtime/` does none", which was true when this file was written and is the gap T033 closed —
`apps/core-api/src/realtime/realtime-vetting.filter.ts` applies the same composition on the push
path, is provided in BOTH `RealtimeModule` modes AND in the standalone `GatewayAppModule`, and the
publisher fails CLOSED without it. Verified by `realtime-vetting-filter.integration-spec.ts` (green,
2026-09-01). The reason it mattered is unchanged and worth keeping: it was benign for `apps/web` only
because the browser filters client-side (`ChatStream.tsx:192`), and an Edge mirror fed by push has no
such backstop. Run the check anyway — it is asserting a security property, not a build status.

---

## 6. Harness keeps working when Landfall fails (FR-040, SC-012) — run the real split

The dev in-process mode cannot prove this. Run the daemon standalone.

```bash
# terminal C: quit the Electron panel entirely (Cmd-Q), leaving the daemon running
```

**PASS**: a live ACP session keeps working, capture continues, the control-plane connection stays up.

```bash
# now kill the daemon too
pkill -9 -f landfall-edge-daemon      # SIGKILL, not SIGTERM
```

**PASS**: the investigator's harness continues to work normally, uninstrumented. No hang, no blocked
tool call, no error dialog in the harness (SC-012).

**FAIL means** the proxy or a guardrail check is on the harness's critical path. The guardrail must
fail **closed on its rules** and **open on the daemon's absence** — and the panel must *show*
guardrail-inactive rather than let its absence be assumed.

---

## 7. Relevance and the interrupt budget (US3, SC-004) — a test, not an eyeball

The failure mode is silent, so script it.

```bash
pnpm nx run edge:scenario -- --scenario=six-investigators
```

Six participants, a scripted event stream, `now` injected, ordering strictly by control-plane `seq`.

**PASS, all four:**

1. **No participant receives more than 4 interrupts** across the whole incident (SC-004, FR-020) —
   and at the ceiling further items **demote to next-turn, never drop**.
2. **No event is delivered back to its author** (FR-017). Note the open question the design flags: an
   own-authored event currently becomes `routine`, which still increments `routineCount`
   (`libs/context-frame/src/delta.ts:108-111`) — decide and assert whether a count constitutes
   delivery.
3. **Every delivered update carries attribution** (FR-022).
4. **Every interrupt names the rule that fired.** Without this, SC-005's survey has nothing to
   correlate against and the ceiling cannot be tuned at all.

**Re-run it.** Byte-identical output, or the router is not pure and the scenario cannot double as an
eval (Principle VII).

**Resolved 2026-09-01 (T216) — this used to be a known limitation and no longer is.** It read: *two
of FR-019's four interrupt triggers ("own line ruled out", and FR-023's exclusionary ordering) are
inert until `line.ruled_out` and `LineClaim` exist.* Both were built (T051, T083), and the scenario
now demonstrates it rather than asserting it as pending — a live run prints
`route.interrupt.own-line-ruled-out.v1` among the rules that fired. So the check is a real one:
**if that rule is absent from the run's output, the trigger has regressed.**

Also check the gate-off branch:

```bash
ADMISSION_GATE_ENABLED=false pnpm nx run edge:scenario -- --scenario=six-investigators
```

**PASS**: **nothing** is promoted to `interrupt` on "confirmed root cause" grounds. With the gate off,
`projectClaims` admits everything, so a naive implementation turns interruptions into the loudest
possible amplifier of ungated guesses. `libs/mcp-gateway/src/confidence.ts:14-30` documents this exact
trap and its fix.

---

## 8. Quorum, and the one that regresses silently (US4)

```
# three agents post supporting signals; two humans vote against
```

**PASS**: the proposal is **rejected**, and the record names the two humans. **FAIL** (accepted, or
"pending" because agent signals were counted) means agent positions reached the tally — FR-025
requires them to be excluded **structurally**, never by a flag someone can flip.

Then, the bridge double-vote check:

```
# one responder votes in the panel; their edge agent posts a position for the same person
```

**PASS**: that responder counts as **one** voter. `libs/vetting/src/quorum.ts:60-87`'s `tallyPositions`
keyed on `voterKey` is the line this protects, and `libs/vetting/test/bridge-quorum.spec.ts` already
covers the shape — extend it against `decideProposal` rather than assuming it is inherited.

---

## 9. Redaction and retention (FR-009, FR-014, SC-007)

```bash
# in the harness, run something whose output contains a fake AWS key, a bearer token,
# a postgres URL with an inline password, and a PEM block
```

**PASS**: none of those values leaves the machine. Inspect the outbound spool file directly, not just
the server side — the guarantee is "removed **on the investigator's machine before anything is
sent**." The entry is marked as redacted so the responder is told, rather than silently rewritten.

**Understand what this check does and does not prove.** SC-007's "zero" is only achievable on the
**structural** path — `CapturedActivitySchema`'s `.strict()` schema, closed enum, and a hint pattern
that cannot hold a command line, which makes the set of transmittable strings enumerable from source.
The regex layer is defence in depth: the CLI's own `redact.go` says it "cannot catch a secret that
does not look like one."

Retention:

```bash
# set the local capture rows' created_at back 8 days, restart the daemon
```

**PASS**: rows older than 7 days are gone; nothing newer is touched; the purge is recorded (FR-014).

```bash
# set the system clock BACKWARD, restart the daemon
```

**PASS**: **nothing is purged.** A backward clock jump must mean "do not purge," never "purge
everything."

Encryption:

```bash
strings <edge-state-dir>/*.db | grep -i '<a phrase from a captured entry>'
```

**PASS**: no match. The payload column is AES-256-GCM with the key in the macOS Keychain. **`PRAGMA
key` does not work here** — `node:sqlite` accepts it, silently ignores it, and leaves a readable
`SQLite format 3.` file, so a plaintext hit means someone reached for that and believed it worked.

---

## 10. Coexistence with the CLI (FR-032)

```bash
# install the CLI alongside Edge, attach both to the same harness
```

**PASS**: the CLI's behaviour is unchanged; both registrations coexist; **neither tool's state
directory is written by the other** (the CLI's spool assumes a single owner per file and takes no
cross-process lock). Assert the directory separation in a test, not by inspection.

Then uninstall Edge.

**PASS**: Edge's registration is `removed`; the CLI's is `left-in-place`, never `removed`; the report
says exactly that per target (`removed` / `left-in-place` / `not-installed` / `failed`), and exits
nonzero only on `failed`.

---

## 11. What cannot be verified locally, and must not be assumed

- **US5 end to end.** There is **no Apple Developer Program membership, no Team ID and no signing
  identity** in this repo today (zero `APPLE_*`/`NOTARY` secrets anywhere in `.github/workflows/` or
  `deploy/`), and **no macOS CI runner** (every `runs-on` is `ubuntu-*`). So FR-041, FR-042's managed
  login-item profile, FR-045's MDM-invoked uninstall, FR-048 and SC-009 cannot be demonstrated here.
  Organization enrollment needs D-U-N-S verification with multi-week lead time — start it before
  implementation, not during it.
- **SC-010 byte-for-byte.** The harness (snapshot every candidate config path by sha256+mtime →
  install → run → uninstall → re-hash → diff) runs locally, but the criterion is stricter than is
  achievable in general: a harness can reformat its own config between snapshot and uninstall. Read it
  as "no Landfall-authored residue and no Landfall-caused byte delta on a quiesced machine."
- **`type: 'panel'` behaviour.** Non-activating panel semantics have had real Electron bugs. Prove it
  with a throwaway spike — panel visible over a full-screen app, focus retained by the harness
  terminal, notification delivered without activation — before sizing the panel tasks.
- **That the Full tier's guardrail hook fires at all.** The single load-bearing unknown for FR-037 is
  whether the target adapter actually routes destructive tool calls through `session/request_permission`
  the proxy can deny. Worse, it can fail **open silently**: the Claude adapter passes
  `settingSources: ['user','project','local']`, and `tools/spikes/agent-sdk-streaming/FINDINGS.md` §3
  measured four tool calls running unbrokered because a bare tool name in `allowedTools` auto-approves
  *before* the permission callback. **Assert that a permission request was observed** for a
  known-destructive probe at attach time; do not assume the mechanism is live.
- **That inbound room context actually reaches the model.** Same discipline, different mechanism, and
  it is the one Phase 1 got wrong first: a design that puts room context in `_meta` on `session/prompt`
  delivers **nothing** to Claude Agent `0.70.0` — `promptToClaude()` (`dist/acp-agent.js:6101`) never
  reads `_meta`, so an unknown key is silently discarded with no error on either side. The carrier is a
  `ContentBlock::Resource` gated on `promptCapabilities.embeddedContext` (`contracts/acp-extension.md`
  §2). **The local check is a round trip, not a schema read**: attach to a real adapter, send a prompt
  carrying a distinctive sentinel string in the resource block, and assert the sentinel appears in what
  the model was given — an end-to-end assertion, since every intermediate layer can accept a field it
  will later drop. Repeat per adapter; only Claude Agent has been verified.
- **A real MDM tenant.** FR-041's "installs unattended through standard managed deployment tooling"
  stays an unverified claim until a named Jamf or Kandji trial runs it — the same gap class
  `specs/OPEN-WORK.md` already records elsewhere ("it was checked with curl, not a real handshake").

---

## 12. Execution record — 2026-09-01 (T216)

This file was run against the local dev stack. What follows is what was **actually executed** and
what was not, because a quickstart with no record of its own last run is a document nobody can tell
apart from an untested one.

### Ran, green

- **§0** — submodule initialized at pin `6d8c3ba`; `pnpm install`; `pnpm dev:up` (Postgres, Redis,
  NATS, OpenFGA, Keycloak, LocalStack, MailHog all up); `persistence:db:generate`. `nx serve core-api`
  boots and `GET /health/ready` returns `{"status":"ok"}` with `postgres`, `redis` and `nats` all
  `up`. **Two findings, both fixed above**: the missing `cp .env.example .env` step (without it the
  service cannot start), and the now-stale Node-CLI note.
- **§1** — `typecheck` and `test` across all eight named projects, and `nx build edge`. Green.
- **§7** — `nx run edge:scenario -- --scenario=six-investigators`. All four PASS conditions hold:
  max interrupts per participant = **4** for all six, one demotion each (never a drop), every
  interrupt names its rule. **Byte-identical across two consecutive runs**, so the router is pure and
  the scenario doubles as an eval. The `ADMISSION_GATE_ENABLED=false` branch behaves: the three rules
  that fire are `action-prohibited`, `own-line-ruled-out` and `severity-escalated` — **nothing is
  promoted on confirmed-root-cause grounds**, which is the trap that branch exists to catch.
- **§2–§5, §8–§10, in their automated form** — the Testcontainers suites that assert the same
  properties: `edge-context-frame`, `edge-context-frame-inmemory`, `edge-context-frame-grpc-boot`,
  `edge-context-frame-cursor-chaining` (§2 frame→delta chaining), `edge-contribute-idempotency` (§4
  exactly-once), `realtime-vetting-filter` (§5 quarantine on the push path),
  `addressed-delivery-isolation`, `edge-vetting-quorum` (§8), `postmortem-redaction` (§9),
  `signals-proxy-guest`, `signals-proxy-timeline`, `signals-audit-attribution`,
  `edge-live-investigation`, `edge-live-investigation-grpc`.

### A real defect this run found, and fixed

**Eight integration suites were dead and nothing reported it.** `893d76c9` (on `dev`) changed the
agent share link from `/o/<slug>/incidents/<id>/agent?ticket=<jwt>` to a short opaque `<base>/j/<code>`
redeemed at `POST /j/<code>/redeem`. Every spec that still did
`new URL(shareUrl).searchParams.get('ticket')` got `null` and failed on `400 ticket required` at the
**first line of setup** — so not one assertion in any of them had run since. They were invisible
because `integration` is `workflow_dispatch`-only and never on the PR gate (CLAUDE.md's CI-minutes
note is why). All eight now redeem through the shipped short-link route and are green; 28 of 29 tests
across them pass and the one exception is skipped with its cause named below.

### The one thing that cannot be fixed in this repo

`edge-live-investigation`'s full-loop case is the only test that drives the **real CLI binary**
(`McpProcess` spawns `landfall-cli/bin/landfall.mjs` from `apps/core-api/package.json`'s
`github:landfalls-ai/landfall-cli#v0.1.1`). That pin is the **pre-rewrite Node CLI** and has never
heard of `/j/<code>`, so it refuses the link. The pin cannot simply be bumped: the CLI is **Go** since
`5ac3f55`, the Node implementation was deleted in `5e698b4`, and the submodule has no `package.json`
at all — there is no newer npm artifact to point at. The harness needs to spawn a **built Go binary**,
which is its own piece of work plus a decision about how CI obtains it. Marked `it.skip` with the full
diagnosis in the file, and flagged `❓ needs-human:` there.

> **Resolved 2026-09-03:** Node bridge deleted (`mcp-bridge.ts` + the `landfall-cli#v0.1.1`
> devDependency); the three specs hit HTTP directly through `test/integration/edge-join.ts` and the
> skipped full-loop case runs again; PR <number pending>.

### The full integration suite, and what is still red (2026-09-01)

`pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand` over all 115 suites.
**Nine suites were repaired by this pass** (the `?ticket=` class above, plus `signals-proxy-lifecycle`,
which fails the same way and is fixed the same way).

**Seven remain red, ALL of them pre-existing and NONE of them caused by this branch.** Verified by
`git stash`ing this phase's work entirely and reproducing the identical seven on clean HEAD — the
right way to answer "did I break this", and the answer is no.

They fall into two groups:

1. **Three cannot pass until the CLI harness is replaced** — `edge-context-enforcement`,
   `incident-lifecycle`, and `edge-live-investigation`'s full-loop case (the last is `it.skip`ped in
   place with its diagnosis; the first two are left exactly as found, because skipping a suite that
   asserts a security property — quarantine at the edge — is a deliberate human call, not something a
   polish pass should quietly do). All three spawn the **real CLI binary** through `McpProcess`, and
   the pinned `github:landfalls-ai/landfall-cli#v0.1.1` is the pre-rewrite **Node** CLI that does not
   understand `/j/<code>`. The pin cannot be bumped: the CLI is Go since `5ac3f55`, the Node
   implementation was deleted in `5e698b4`, and the submodule ships no `package.json`. The harness
   needs to spawn a built Go binary, which is its own work plus a decision about how CI obtains it.
   **❓ needs-human** — this is the same root cause as `893d76c9` landing server-side without the
   harness moving with it.
   **Resolved 2026-09-03:** Node bridge deleted; all three specs hit HTTP directly (`edge-join.ts`);
   PR <number pending>.
2. **Four are unrelated to this feature entirely** — `org-memory`, `dual-track`, `chat-reaction`
   (all three drive the diagnosis agent and depend on a live model), `opsgenie-ingest` and `vetting`.
   Recorded here as observed, not diagnosed: they are outside Landfall Edge's surface and outside this
   phase's remit, and guessing at them in a polish pass would be worse than naming them.

### Not run locally, and why

- **§2, §3, §4 (manual half), §6, §9's on-disk checks, §10** need the **Electron panel** and a **real
  coding-agent harness** driven by a person: pasting a join link into a running panel, killing a
  socket mid-loop, quitting the app with Cmd-Q, `strings` over a real state directory, installing the
  CLI alongside Edge. `apps/edge`'s Electron binary is deliberately not installed
  (`pnpm.onlyBuiltDependencies`, T006), and none of these is scriptable headlessly. Their automated
  counterparts above cover the server-side property in each case; the human-in-the-loop half is a
  **fleet-pilot** item, not a CI one.
- **§11 in full** stands exactly as written. Nothing in it moved: US5 end to end still needs T001
  (Apple enrollment, unstarted) plus T141; SC-010 byte-for-byte, `type: 'panel'` on macOS 14/15, the
  guardrail hook actually firing, inbound context reaching the model on adapters other than Claude
  Agent, and a real MDM tenant are all owned by the **US5 fleet pilot** and the repo owner, not by
  this branch.
