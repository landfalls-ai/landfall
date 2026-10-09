# Collaboration harness: several people, several agents, one war room

**Status:** built 2026-09-13, realizing Phase 1 and the sharing plays of
`MULTI-INVESTIGATOR-RESEARCH.md`. Code: `libs/diagnosis-agent/local-harness/collab/`.

The harness puts N real members of one organization, each with M real `landfall serve`
agents, into one incident room, and drives them through plays that assert what crosses
between them and measure how fast. No model runs anywhere in it: a run takes about a
minute, needs no Ollama, and is safe to repeat. It works against a local core-api and,
with a users file, against a deployed one.

## What one run does

1. **People.** The first investigator registers (or logs in) and creates or reuses the
   organization. Every other investigator registers (or logs in), is invited by the
   owner through the real invitation route, has the single-use token read out of
   MailHog the way a browser would, and accepts. Sessions are cached under
   `local-harness/.runs/collab/session.json` and revalidated, so reruns reuse the same
   users and memberships.
2. **Room.** An incident is created through the API and opened with a title, the way a
   web declaration is. `--incident=<id>` joins an existing room instead;
   `--scenario=<key>` creates it from a simulation scenario through the real ingest
   trigger.
3. **Gate.** The org's admission-gate mode is read and switched to `on` for the run if
   it is not already. The product kill switch cannot be changed from here; if core-api
   runs with `ADMISSION_GATE_ENABLED=false`, the held-then-admitted plays are skipped
   and the run says so loudly.
4. **Agents.** Each investigator mints their own share link and their agents redeem it,
   which is what attributes an agent to that human server-side. Every agent is its own
   `landfall serve` process with its own working directory and XDG config, state and
   runtime homes, because the CLI keys its spool and hook socket by working directory.
5. **Plays**, each an independent pass/fail check with evidence:

   | play | what it asserts |
   |---|---|
   | `join-brief` | every agent's `get_brief` names the incident |
   | `note-broadcast` | one agent's ungated note reaches every other agent |
   | `finding-admin-held` | another investigator's finding is stamped gated, staged, invisible to every other agent, and visible to its author marked `staged` |
   | `finding-admin-admitted` | the org admin admits it directly with a reason |
   | `finding-admin-visible` | it then reaches every other agent |
   | `admitted-finding-reaches-get-updates` | the ranked `get_updates` path carries it in full (a failure here with `read_timeline` passing is a delivery gap in the product, reported rather than masked) |
   | `finding-corroborate-*` | the same, unlocked by a different human corroborating instead of an admin |
   | `artifact-handoff` | an artifact one agent uploads is visible to every other agent |
   | `artifact-content-by-http` | another investigator's own edge credential can fetch a shared markdown file's bytes (the server allows it) |
   | `artifact-content-by-tool` | another investigator's agent reads the file's words through `read_artifact` (falls back to `search_context`, and stays red, on a CLI without that tool) |
   | `artifact-content-by-search` | a word that exists only inside a shared text file is found by `search_context` (the file's excerpt rides its timeline row) |
   | `voice-segments-on-timeline` | a two-speaker voice conversation, streamed as transcript chunks, lands as speaker-attributed `voice.segment` rows |
   | `voice-transcript-reaches-agents` | every agent finds the spoken words by `search_context` |
   | `voice-transcript-in-get-updates` | `get_updates` shows the spoken words |
   | `presence-roster` | the room lists every agent, present, under its own human |
   | `search-finds-admitted-finding` | another investigator's agent finds the admitted finding by search |

   Every check is green against the current product and CLI. Two of them went green on
   2026-09-13: `artifact-content-by-tool` needs a CLI with `read_artifact`
   (landfalls-ai/landfall-cli#14; until the next release ships, point `LANDFALL_BIN` at a
   build of `main`), and `voice-transcript-in-get-updates` needed `voice.segment` in the
   delta's substantive types (the same change delivers an item admitted after an agent's
   cursor passed it). An older CLI on `PATH` turns the artifact check red, which is the
   intended signal; use `--skip=artifact-content` for a green run of the rest there.

6. **Telemetry.** Per agent: tool calls and bytes received, by tool. Per shared item:
   publish-to-first-sighting latency and poll count for every observer.

## Run it locally

Prerequisites: `pnpm dev:up` (Postgres, Redis, NATS, OpenFGA, MailHog), a core-api
serving the current checkout, and the Go CLI on `PATH` (or `LANDFALL_BIN=<path>`).

```bash
# a core-api with the gate on, on its own port (leave any other instance alone);
# INTEGRATIONS_ALLOW_INSECURE_URL=true is needed only for --scenario, so the org's
# AWS connection may point at plain-http LocalStack (refused otherwise: scheme_not_https)
PORT=3002 ADMISSION_GATE_ENABLED=true INTEGRATIONS_ALLOW_INSECURE_URL=true pnpm nx serve core-api

# three members, one agent each
CORE_API_BASE_URL=http://localhost:3002 pnpm nx run diagnosis-agent:collab-harness -- --users=3

# two agents per member, keep the fleet joined and open the printed room link in the browser
CORE_API_BASE_URL=http://localhost:3002 pnpm nx run diagnosis-agent:collab-harness -- --users=3 --agents-per-user=2 --keep

# join a room you declared in the web UI, to watch the plays land there
CORE_API_BASE_URL=http://localhost:3002 pnpm nx run diagnosis-agent:collab-harness -- --incident=<id>
```

The default local plan seats three members. `--users=4` and above hits the seat limit
(a 402 the harness explains) unless `--org` points at an organization on a larger plan.
`/auth/register` allows five registrations per fifteen minutes; the first run creates
users, later runs log in.

Every run writes `local-harness/.runs/collab/<runId>/` with `report.json` (the checks),
`telemetry.json`, `run.log`, and one `agents/<label>/` home per agent (its CLI config,
state and spool, useful when a share never left the machine).

## Run it against a deployment

Invitations are delivered by email, so the harness cannot invite remotely. Supply
existing members of one organization:

```json
[
  { "email": "owner@example.com", "password": "...", "name": "owner" },
  { "email": "second@example.com", "password": "...", "name": "second" },
  { "email": "third@example.com", "password": "...", "name": "third" }
]
```

```bash
CORE_API_BASE_URL=https://api.landfalls.ai WEB_BASE_URL=https://app.landfalls.ai \
  pnpm nx run diagnosis-agent:collab-harness -- --users=3 --org=<slug> --users-file=/path/users.json
```

The first entry must own or administer the organization (it admits findings and switches
the gate mode). Passwords from a users file are never written to the session cache.

## Flags

| flag | default | meaning |
|---|---|---|
| `--users=N` | 3 | members in the organization |
| `--agents-per-user=M` | 1 | agents per member |
| `--org=<slug>` | `collab-harness` | organization slug |
| `--users-file=<path>` | | existing users, required remotely |
| `--incident=<id>` | | join an existing incident |
| `--title=<text>` | timestamped | title for a created incident |
| `--scenario=<key>` | | create the incident through a simulation scenario and the ingest trigger |
| `--join=link\|token` | `link` | share link minted by the human (the product flow) or the member's session token |
| `--observe-timeout=ms` | 60000 | wait budget per observer per play |
| `--keep` | | keep the fleet joined until Ctrl+C |
| `--skip=<ids>` | | skip plays: `brief,note,admin,corroborate,artifact,presence,search` |

Environment: `CORE_API_BASE_URL` (default `http://localhost:3001`), `MAILHOG_API_URL`
(default `http://localhost:8025`), `WEB_BASE_URL` (for the printed room link),
`LANDFALL_BIN`.

## Reading a failure

- **`finding-*-held` failed with "leaked to ..."**: a gated finding reached another
  agent before any human decision. That is the invariant Main-Context Integrity
  (`specs/20260904-095747-main-context-integrity/`) exists to hold. Check the gate line
  at the top of the output first.
- **`finding-admin-visible` passed but `admitted-finding-reaches-get-updates` failed**:
  the raw timeline delivered the admitted finding but the ranked delta did not. Look at
  `telemetry.json`'s `rawDeliveries` for which observers, and at the cursor semantics in
  `apps/core-api/src/edge/room-state.port.ts`.
- **"the finding never landed on the raw timeline"**: the agent's background bridge did
  not publish. The spool is under `agents/<label>/state/landfall/spool/`; the process's
  stderr is in the harness log.
- **Everything failed with 403 right after bootstrap**: the core-api you pointed at
  cannot authorize the members it just created. A core-api process that outlived an
  OpenFGA container restart does exactly this; restart it.

## Observations from the first runs (2026-09-13, local, gate enforcing)

- All plays pass with 3 members × 1 agent and 3 members × 2 agents. Publish-to-visible
  for an admitted finding was under 250 ms through `get_updates`; an ungated note took one
  bridge drain interval (about 1.5 s); artifacts and presence were immediate.
- **Ownership is per human, not per agent.** A second agent run by the same person sees
  that person's other agent's staged finding, marked `staged`, before any admission. The
  held play expects that; only other humans' agents must see nothing.
- **Simultaneous joins collide.** Six agents redeeming their links in the same instant
  made two redemptions lose every optimistic-concurrency retry on the incident timeline
  and get refused (410). The harness now joins agents one at a time. A real room where
  several people paste links at once could hit the same window.
- `read_timeline` costs 5 to 15 KB per call on a small room; `get_updates` a few hundred
  bytes. Per-agent totals are in the telemetry section of every run.

## What it deliberately does not do

- It does not run a model. A run with real Claude Code sessions joined by their own
  share links is the manual companion: run with `--keep`, open the room, and join as
  yourself with the `landfall` MCP tools.
- It does not stage claims of the causal class (two corroborators); the finding plays
  use the observation class, whose bar is one corroborator with a human in the chain.
- It does not fetch artifact bytes from an agent. The edge surface has no artifact read
  tool; the play asserts the `artifact.shared` event reaches every other agent.
