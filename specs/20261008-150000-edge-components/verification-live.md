# Live verification: live updates and the dual connection (2026-10-08)

Against a real local stack, run from this branch:
- core-api on :3013, with `BACKGROUND_ROLES=diagnosis,relay,sweeps,reactors` and `ADMISSION_GATE_ENABLED=true`;
- web on :5183;
- Postgres, Redis, NATS, OpenFGA and Keycloak in Docker;
- LocalStack for the `cloudfront-5xx` scenario;
- Beacon on local Ollama `qwen3-coder:30b`.

Clients:
- **Terminal (alice):** Claude Code 2.1.293 in tmux, running the mod from `landfall-cli` `edge-components`, recorded with asciinema.
- **Desktop (bob):** the real Claude desktop app's Code tab, launched with `CLAUDE_CODE_PLUGIN_DIRS` pointing at the same mod. The app was driven with keystrokes, and its window was recorded and screenshotted (window capture only).
- **Incident commander (carol):** the web war room in a recorded headless browser.

Harness: `pnpm nx run diagnosis-agent:pair-harness -- --story=edge-live --permissions=auto --keep-room --mod=…`. The run directory is `libs/diagnosis-agent/local-harness/.runs/pair/pair-1791467550218/` (report.md, latency.json, alice.mp4, warroom.webm, incident.mp4).

## Measured (run 2, after the fixes)

| What | Latency | Target |
|---|---|---|
| Desktop agent in the room after its link was pasted (includes the model's turn) | 12.7 s | none |
| Terminal status line shows the room after the link was pasted (includes the model's turn) | 6.7 s | none |
| Beacon's step line in the terminal band, from `agent.step` | 0.29 s | < 2 s |
| Teammate's staged finding as the terminal vote card, from `claim.staged` | 1.6 s | < 2 s |
| Key 5 vote, as corroborated and admitted on the timeline | 0.70 s | < 2 s |
| New widget toast in the terminal, from `edge.widget` | 0.36 s | < 2 s |
| Status change reaching the terminal, from `status.changed` | 0.26 s | < 2 s |
| Open wall refreshing on its own | every 15 s (observed) | 15 s |

**Run 1, before the fixes:**
- **Vote card:** 10.3 s. The server's realtime vetting filter holds unadmitted claims back from edge sockets, and the daemon waited for its 30 s re-read; it now re-reads attention every 1.5 s while watching, and at once on claim events.
- **Beacon step:** 10.9 s. This was the harness measuring late, not the CLI.
- **Vote:** refused, "run landfall login". The harness people had no CLI sign-in; the harness now writes one per person.
- **Desktop link:** HTTP 410, because the harness had already redeemed the single-use link.

## Dual connection
- Desktop agent and mod in one room: the band shows **agent ✓**, and `/room` shows "your agent: in the room".
- Terminal agent and mod in one room: the band shows **agent ✓**.
- A vote cast from the terminal reached the desktop band live ("finding admitted: #32 corroborated and admitted").
- Joining from the mod (`/incidents`, then Enter) puts the agent in the room without a paste. In the CLI tests this took 52 ms end to end.

## Found during the live runs
- **Fixed:** widget titles shown as ids, a duplicated roster agent, text widgets drawn with "DBG", vote latency, the CLI sign-in in the harness, and the single-use link in the harness.
- **Fixed after run 2** (`landfall-cli` `800c03b`, `1577be3`): a person attached to two rooms got the older room in their panes; the mod and the CLI now prefer the room the session's agent is in, then an open room, then the newest, and every call passes `--room`. The geo "Region" labels came from a widget the local model built with one label for every query; `landfall wall` restores the names from the query definition when it can.
- **Open, server side:** the server should give each grouped CloudWatch query a unique Id and a region label.
- **Open:**
  - The server should nudge edge sockets when a claim is staged; until it does, a vote card waits on the CLI's 1.5 s poll.
  - `connection` never reports `disconnected` when the realtime socket drops, so "Reconnecting to the room…" cannot show yet.
  - `/lb` in this lab says the room's AWS connection could not read load balancers: LocalStack here does not serve ELBv2.
  - The desktop showed two Landfall status entries, because the installed mod (0.4.0) and the dev mod both loaded. A user with one mod sees one.
  - The desktop agent noticed its join brief was stamped seq 14 while the newest hypothesis was #70.

## The /landfall console, live (2026-10-09)

Same local stack, harness story `edge-console` (`pnpm nx run diagnosis-agent:pair-harness -- --story=edge-console --permissions=auto --mod=…`), the real CLI built from `landfall-cli` `edge-components`, terminal only. The desktop half is owed: the Mac's screen was locked, and the Claude desktop app can only be driven with it unlocked. Runs `pair-1791524333545` (before the fixes) and the run after them.

| What | Run 1 | Run 2 (after fixes) |
|---|---|---|
| `/landfall` with no room lands on the picker | yes | yes |
| Enter in the picker to the room on the status line | 1.3 s | 1.8 s |
| Shared context in the conversation on join, no turn started; the agent names the incident, severity and status without a tool | yes, 2 s answer | yes |
| Beacon's step line on the band | 0.38 s | 0.24 s |
| Teammate's staged finding as the vote card | 0.65 s | 1.6 s |
| Key 5 vote, corroborated and admitted | 0.46 s / 0.64 s | yes |
| New widget toast | 0.37 s | Beacon built no chart this run |
| Status change to the terminal | 0.43 s | 0.17 s |
| Open wall re-reads on its own | yes | yes |

The harness's page-text check for the vote on carol's web page missed in both runs; the timeline has the vote, so that check is the harness's.

**Found in run 1 and fixed** (`landfall-cli` `949a377`, `796ebbf`, `eec165a`, `71aed11`, `512a463`):
- An agent with its own `LANDFALL_AGENT_LABEL` adopting a room the person joined from the console made a second seat. The console's seat was reaped 60 s later, the room read "collab-alice left", and the console's reads under that seat were refused (`no-live-grant`). The adopting agent now joins the console's seat, and console reads use a seat that is in the room. Run 2: one join, no departure.
- The LB tab blamed the room's AWS connection for Landfall's own refusal. It now says Landfall refused the read, and after mitigation that live reads end once the incident is mitigated or resolved (the server revokes signal grants at mitigated, by design).
- Home's people rows overflowed with real names (`(you)` wrapped onto a second line).
- Home's Latest showed plumbing (`no-live-grant`, memory extraction); it now shows room news, and a refused read reads as a plain sentence on the timeline.
- The switcher showed counts on People and Timeline; only Vote keeps one.

**Open, for the operator:** the picker orders by severity before age (the approved spec), so a brand-new incident with no severity yet sorts below every older SEV2 room. In this org (31 stale open harness rooms) it fell off the visible list; the story has carol set SEV1 before paging, as an incident commander would.
