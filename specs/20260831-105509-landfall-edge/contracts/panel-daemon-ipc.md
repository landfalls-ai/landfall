# Contract: panel ⇄ daemon local IPC

**Feature**: `20260831-105509-landfall-edge` | **Applies to**: A5 (panel before room), A6
(local-first), FR-004, FR-027, FR-040, SC-012.

Landfall Edge is **two processes** (plan.md, research.md R1): a headless launchd-supervised daemon
and a non-activating Electron panel. This is the channel between them. It reuses
`EDGE_AGENT_INTEGRATION.md` §6.1.1's socket model — its hash derivation, its mode enforcement and its
framing — rather than inventing a second local IPC scheme, with **two deliberate narrowings that
Transport states explicitly** (a different state-dir root, and no `<pid>` component or union read).

## Why two processes at all

US5 AC6, FR-040 and SC-012 all require the investigator's harness to keep working when Landfall fails,
and Appendix B already orders "Edge daemon and local mirror" (2) ahead of "Desktop panel" (3). **A
quit or crashed panel must not tear down a live ACP pipe**, and a crashed panel must not stop capture
or the control-plane connection. The daemon is the load-bearing half; the panel is the replaceable one.

## Transport

Unix domain socket, inherited from §6.1.1 — with **two deliberate narrowings**, stated here rather
than left to be discovered as a discrepancy. §6.1.1's actual derivation
(`EDGE_AGENT_INTEGRATION.md:388`) is `$XDG_RUNTIME_DIR/landfall/<sha256(realpath(cwd))[0..16]>/<pid>.sock`:

1. **Different root.** `<state-dir>` (`XDG_STATE_HOME` / `~/.local/state/landfall-edge/`), not
   `$XDG_RUNTIME_DIR`, and never the CLI's directory. Justified in the table below and in plan.md;
   note that on macOS — the only FR-047 target — `XDG_RUNTIME_DIR` is simply unset anyway, and
   §6.1.1's own fallback is already a `~/.local/state/` path, so this is closer to §6.1.1's real
   macOS behaviour than to a departure from it.
2. **No `<pid>` component, and therefore no union read.** §6.1.1 is explicit that there is *"one
   socket per serve process"* and that *"a hook queries every socket in the directory and unions the
   results,"* because two agent windows on one repository are two `landfall serve` processes with two
   cursors. Edge is **one launchd-supervised daemon per user session**, so one socket per workspace
   is correct and a union read would have nothing to union. This is a narrowing that depends on the
   single-daemon invariant: if Edge ever runs more than one daemon per workspace, the `<pid>`
   component and the union rule must come back. Assert the invariant (a single-instance lock at
   daemon start) rather than assume it.

| Property | Value | Why |
|---|---|---|
| Path | `<state-dir>/run/<workspace-key>.sock`, where `workspace-key = sha256(realpath(cwd))[0..16]` | §6.1.1's **hash derivation**, reused. The path around it is deliberately narrowed — see below |
| State dir | `XDG_STATE_HOME` / `~/.local/state/landfall-edge/` — **Edge-owned, never the CLI's** | The CLI's spool "assumes a single owner per file and takes no cross-process lock" |
| Directory mode | `0700` | **This is the entire enforcement story.** Node exposes no `SO_PEERCRED`, so the directory mode is what keeps another local user out — §6.1.1 says so explicitly |
| Socket mode | `0600` | Same |
| Network listener | **None, ever** | §6.1 and §8.1-8.4: the bridge must not listen on a public network interface. The ACP proxy is spawned-subprocess stdio in both directions, so the guarantee still holds — and this contract shows it holds rather than asserting it |
| Framing | newline-delimited JSON-RPC 2.0 | Same shape the CLI's MCP stdio server uses; no new serialization |

**`sun_path` is 104 bytes on macOS, and this has already cost this project once.**
`specs/20260822-golang-cli-rewrite/contracts/socket-ipc.md:38-46` documents the cap, and records at
`:43` that the default macOS `$TMPDIR` (`/var/folders/<30-char id>/T/`) pushes runtime-dir socket
paths to ~112 bytes, which **silently broke 14 of the Node suite's 358 tests** — the discovery that
forced the Go port to length-check explicitly. Therefore:

- the path is **length-checked at construction**, before `listen()`;
- an over-length path surfaces as a **real, named error**, never a degradation to "daemon not
  running";
- the panel's handshake distinguishes *daemon absent* from *socket unusable* and shows the difference.

## Verb surface

§6.1.1 keeps a deliberately minimal three-verb surface (`status` / `peek` / `consume`) with **no verb
that writes to the room and no verb that returns a token**. The panel genuinely needs writes — a human
casts votes and claims lines from it (spec.md:402: "Decisions happen in the Landfall panel or a
bridged chat workspace") — so this contract widens that surface. **The boundary is re-derived here
rather than widened by default.**

### Read verbs (from the local mirror, never the network — A6)

| Verb | Returns |
|---|---|
| `status` | daemon health, control-plane connection state, attached tier per harness, **guardrail active/inactive/stale PLUS its enforcement (blocking/advisory)**, mirror `asOfSeq` and `freshnessMs` |
| `frame` | the local mirror's current frame: brief (established / working theory / disproved / open), participants, line claims, open proposals — **with its age** (FR-004) |
| `timeline` | mirror entries since a cursor, deduped by `seq` |
| `deliveries` | pending tiered deliveries for this participant, with attribution (FR-022) |
| `harnesses` | discovered harnesses, instrumentable tier per harness, and the tradeoffs to display (FR-043, FR-033) |
| `guardrails` | the guardrail RULE SET itself, for the Full tier's PDP (T160/T161) |
| `health` | the OPERATOR-facing per-component verdict, folded from `status` (T218) |
| `cliRooms` | the `landfall` CLI room daemon's rooms and every reader's cursor, from a background poll of its Unix socket (specs/20260922-local-room-daemon, FR-012); `available: false` when no daemon runs |

**Two verbs were added after this table was first written, and both are recorded here rather than
left to be discovered from the code** (found by T217's cross-artifact pass, 2026-09-01 — `guardrails`
had shipped in T161 and never reached this document, which is exactly the drift the "re-derived rather
than widened by default" rule above exists to prevent):

- **`guardrails`** returns the RULES, where `status.guardrail` returns only the STATE. It exists
  because the Full tier's PDP runs in a **different process** from this daemon — the ACP proxy is
  spawned by the investigator's editor, not by launchd — so without it that process would have to open
  the encrypted mirror as a second writer (against `data-model.md` §10's single-owner rule) or fetch
  the rule set per tool call (which A6, SC-008 and FR-013 each forbid independently). It returns rules,
  never a credential.
- **`health`** is NOT a second `status`. `status` is the PANEL's read: raw values, un-judged, for the
  person the values are about. `health` is the OPERATOR's read: the same `StatusResult`, folded into a
  per-component verdict (`ok`/`degraded`/`down`) against named thresholds, so a fleet of daemons can be
  alerted on without every operator re-deriving them. The constitution's Definition of Done requires
  observability, and T218 requires the two stay distinct — collapsing them serves neither audience, and
  deriving `health` from the same object is what stops the two ever disagreeing. It returns no
  credential and no room content.

**`status.guardrail` carries TWO facts and they are never collapsed (T171/T174).** `state`
(`active`/`inactive`/`stale`) is about the RULE SET: is one cached, enabled and fresh?
`enforcement` (`blocking`/`advisory`) is about the MECHANISM: is anything going to consult those rules
BEFORE a tool runs? They are independent, and reporting only the first is how a panel says
*"Guardrails active — actions your organization prohibits are refused before they run"* on a machine
where no pre-execution hook is registered and nothing is refused at all. That is not hypothetical: it
is how this feature originally shipped, and it is why `enforcement` is measured from the harness's own
settings file on each read rather than from an in-memory flag an attach set — the daemon restarts, and
the investigator can delete the hook by hand. `blocking` requires a measured deny path that is
registered *right now*; every unknown answers `advisory`.

Every read is served from the local mirror. A control-plane partition degrades a read to **stale,
marked with its age** — never a hang, never an error, never an empty view (US1 AS4).

### Write verbs (enqueued to the outbound spool, never issued synchronously)

| Verb | Effect |
|---|---|
| `vote` | enqueue a Human Vote on a proposal |
| `proposeOpen` / `proposeWithdraw` | enqueue a Proposal open / withdraw |
| `lineClaim` / `lineRelease` / `lineTransferConfirm` | enqueue a LineClaim operation |
| `attach` / `detach` | change the attach tier for a harness (FR-033) |

**Rules for every write verb.**

- The panel supplies **no identity**. `humanActorId` is the daemon's edge-session subject, which is the
  verified session subject server-side (`req.user.sub`) — never a value the panel can name. An
  attention feed or a vote keyed on a client-supplied identity is a read of, or a write as, somebody
  else's queue.
- Each write carries a **client-generated `idempotencyKey`** and is enqueued on the spool, so a panel
  crash between enqueue and publish cannot duplicate or lose it
  (`control-plane.md` §4.2).
- The verb returns **accepted / rejected-locally**, not the server's verdict. The verdict arrives back
  through the normal mirror update, so there is exactly one path by which state becomes true.
- **Nothing a person typed is spooled unredacted (FR-009).** Every write here carries free text — a
  proposal `statement`, a vote `reason`, a line `label`, each up to 400 characters — that is appended
  to an append-only timeline and broadcast live to the whole room, so a connection string pasted in
  while explaining a vote is a credential published to every current participant and kept forever.
  `enqueue` runs `libs/edge-redaction`'s `serializeCapture` chokepoint — the same module, ruleset and
  fail-closed assertion the capture path uses — **before** `Spool.accept` fsyncs, so the raw text is
  never on the laptop's disk at all. A residual violation is a `rejected-locally` naming the CLASS
  and never the value; a write whose redaction would break a shape-constrained field (a `lineKey`, an
  `idempotencyKey`) is refused locally rather than queued to 400 forever. When something was removed
  the ack carries `redactionCount`, because redaction never silently rewrites what somebody wrote.
  The server runs the same module again on arrival (`control-plane.md` §6) for the callers that are
  not this daemon.

### Verbs the panel cannot call (the daemon's other local clients)

Four verbs on this socket are **not part of the panel surface at all**, and the containment is
structural rather than documentary: `panel/main.ts` builds its preload bridge from
`READ_VERBS + WRITE_VERBS + LIFECYCLE_VERBS` and nothing else, so the sandboxed renderer cannot reach
any of them. They are recorded here for the same reason `guardrails` and `health` are — a verb
discovered only from the code is exactly the drift the rule above exists to prevent.

| Verb | Caller | Effect |
|---|---|---|
| `hookEvent` | `capture/hook-bridge.ts --mode=capture` (the Default tier's installed `PostToolUse` hook) | one RAW per-host hook payload into `CapturePipeline`, normalized daemon-side |
| `hookGate` | `capture/hook-bridge.ts --mode=gate` (the Default tier's installed `PreToolUse` hook) | one RAW per-host PRE-execution payload through the guardrail PDP, answered with a VERDICT the hook relays back to the harness (FR-037) |
| `captureEvent` | `acp-agent/main.ts` (the Full tier's editor-spawned ACP process) | one ALREADY-NORMALIZED `HarnessEvent` into `CapturePipeline` |
| `guardrailDecision` | `acp-agent/main.ts` | one already-made, already-enforced PDP decision onto the audit / room-visible path (FR-038) |

**Why `hookGate` is the one verb here that returns a verdict.** Every write verb returns
accepted/rejected-locally and never the server's answer; `hookEvent` returns a count; every read serves
the mirror. This one is a QUESTION the caller is blocking on — a `PreToolUse` hook process is holding
the investigator's tool call open until it answers — so folding it into the capture group would make
"capture is fire-and-forget and may never delay a turn" untrue for one of its members. It exists
because FR-037's Default-tier claim is otherwise only a design: `guardrails/hook-gate.ts` and
`onHookGate` were both built and unit tested with **zero call sites**, no `PreToolUse` hook was ever
registered, and the panel and the attach picker both told the investigator that guardrails at this
tier *"really do block"*. It is **not** an approval verb — it IS the PDP, running the same engine, rule
set and fail-closed-on-rules posture the Full tier uses, and it has no parameter that could ask it to
allow something the rules refuse. Every failure path (an unparseable payload, an unknown host, a throw)
returns an explicit ALLOW, because a throw would become a JSON-RPC error the bridge turns into a clean
exit-0 allow — i.e. it would silently disable the guardrail rather than announce itself. That is the
fail-open-on-Landfall's-own-absence direction FR-040/SC-012 require, taken deliberately.

**Why the last two exist.** The Full tier's PDP and capture tap run in a **different process** from
the daemon — `acp-extension.md` §0 Correction 1: in ACP the client spawns the agent, so the
investigator's *editor* spawns the ACP proxy while launchd spawns the daemon. That process therefore
makes every Full-tier permission decision and sees every `session/update`, and owns **neither** the
outbound spool (`data-model.md` §10's single-owner rule) nor `CapturePipeline`. `guardrails` is the
same widening in the outbound direction; these two are the return path. Without them the Full tier
enforces correctly and **records nothing** — which is how it originally shipped, with FR-038 silently
meaning "every Default-tier decision" and the tier's entire capture purpose inert.

**Neither is an exception to the rules below.** `guardrailDecision` permits nothing and answers
nothing: the decision was taken locally and already enforced on the ACP handshake before the verb is
called, and it carries only the record. `held-for-human` is recorded by nobody here — the human's
answer belongs to the human's identity, on the approval path (T166). And because both payloads arrive
over a socket, both are **re-validated field by field** on arrival (`ipc/acp-verbs.ts`) against the
same closed enums and patterns the server validates with; a field that fails is a refusal with a
reason, never a silent repair.

### Verbs that must NOT exist

- **No verb returns a token or credential.** §6.1.1's original rule, kept. The panel authenticates by
  filesystem permission, not by holding a secret.
- **No verb executes a command, spawns a process, or writes to a harness's configuration.** Those are
  daemon-internal, journaled operations (`data-model.md` §11), not panel-callable.
- **No verb bypasses the guardrail PDP** or answers a `session/request_permission` on the agent's
  behalf without a human in front of it.

## Lifecycle and failure modes

| Situation | Contract |
|---|---|
| Panel starts, daemon running | connect, `status`, then `frame` |
| Panel starts, **daemon absent** | show "not running" plus a start affordance. **Do not block the harness** — the harness path does not involve the panel at all |
| Panel quits or crashes | **daemon is unaffected**: capture, the mirror, the control-plane connection and any live ACP pipe all continue. This is the reason for the split |
| Daemon restarts (launchd `KeepAlive`) | panel reconnects with backoff; `ThrottleInterval` prevents a crash-loop hot-spin |
| Socket path too long | named error, surfaced (see above) |
| Daemon running but control plane unreachable | reads succeed from the mirror, marked stale; writes enqueue; `status` reports disconnected — the panel never presents stale state as current |
| Guardrail rule set stale | `status` reports it, and the panel shows it. A stale set keeps enforcing and **may never relax** (`acp-extension.md` §5) |
| Guardrail rules cached but no `PreToolUse` hook registered | `status.guardrail` reports `state: active` with `enforcement: advisory`, and the panel says "Guardrails recording only" — never green, never "refused before they run" |
| Daemon absent on a `PreToolUse` hook | the hook exits **0** and the tool call proceeds. FR-040/SC-012 require an investigator to be able to quit Edge and keep working; a guardrail that survived Edge's absence could strand somebody mid-incident |

**Guardrail-inactive must be visible, not inferred.** A local PDP is only as strong as the process
running it, and FR-040/SC-012 *require* that an investigator can quit Edge and keep working. So the
panel showing "guardrails inactive" is part of the honest framing of FR-037, not a nicety —
research.md R8 records this as the limit a regulated buyer will otherwise misread.

## Development convenience, and its boundary

In dev only, the Electron main process may host the daemon in-process so `nx serve edge` is one
command. **The socket contract stays identical in both modes** — the panel always speaks this protocol
and never reaches into daemon internals directly — so a bug that only appears across the real process
boundary cannot be masked by the dev shortcut. Production always runs two processes, with launchd as
the daemon's supervisor.
