# Spike: Agent SDK streaming-input as a push channel

GitHub issue [#242](https://github.com/pickjonathan/landfall/issues/242) · story #196 · epic #186

A minimal prototype over the **Claude Agent SDK's streaming-input mode**: one
long-lived session whose `prompt` is an async generator, into which a simulated
war-room event is yielded *mid-investigation*. It demonstrates the event
steering the next turn, and `interrupt()` cancelling a turn in flight on a
high-severity event.

**The findings are the deliverable — read [`FINDINGS.md`](./FINDINGS.md).** The
code exists to produce them, and to let you re-run the measurement yourself.

## This is a spike, not a component

It is deliberately outside the pnpm workspace. `pnpm-workspace.yaml` globs
`tools/*`, and this package sits one level deeper at `tools/spikes/…`, so it is
invisible to `pnpm install`, to Nx, and to `pnpm test`. That is on purpose:

- it pulls in `@anthropic-ai/claude-agent-sdk` and `zod`, and neither belongs in
  the platform's dependency graph on the strength of a spike (Principle I);
- the demo makes **real model calls**, so it must never run in CI.

It therefore has its own `package.json` and npm lockfile. Nothing imports it and
nothing builds it. If the decision task ([#245](https://github.com/pickjonathan/landfall/issues/245))
picks the SDK-wrapper lane, the production code is a new spec — not a promotion
of this directory.

## Running it

Needs an authenticated Claude session (the SDK spawns the `claude` CLI and
inherits its credentials — no `ANTHROPIC_API_KEY` required if you are already
logged in).

```sh
cd tools/spikes/agent-sdk-streaming
npm install
npm run demo
```

Takes 60–120 seconds and costs a handful of model turns. `SPIKE_MODEL` overrides
the model (default `claude-opus-5`).

## What it does and does not touch

Nothing real. The war room is simulated in-process (`src/room.mjs`) and the
telemetry is a canned constant (`src/metrics.mjs`) — no incident, no database,
no cloud credential, no realtime bus. The only reachable tool is the in-process
MCP `query_metrics`; every built-in that could reach a shell, the filesystem or
the network is in `disallowedTools`, and `canUseTool` denies anything not on the
allow-list. An unattended run cannot act on the machine it runs on.

The canned telemetry deliberately **does not explain the incident**: 5xx climbs
while latency, CPU and request rate stay flat. The explanation — a rollback at
14:02, build 2.31.4 — exists only in the room event. That is what makes
"did the event steer the turn?" answerable rather than a judgement call: if the
model cites the build number, it got there from the room and nowhere else.

## Layout

| File | Role |
|---|---|
| `src/demo.mjs` | The spike: session wiring, instrumentation, the observations report |
| `src/room.mjs` | Simulated war room — a push source with an unbounded queue |
| `src/metrics.mjs` | Canned telemetry as an in-process MCP tool |
| `FINDINGS.md` | The write-up: latency, UX surface owned, permission handling |
