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
