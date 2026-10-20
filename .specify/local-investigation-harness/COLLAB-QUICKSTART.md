# Collaboration harness: several people, several agents, one war room

**Status:** built 2026-09-13, realizing Phase 1 and the sharing plays of
`MULTI-INVESTIGATOR-RESEARCH.md`. Roles per person, a second organization and a clean
exit (`--end`) were added 2026-10-19 for repeated runs (`REPEAT-INCIDENTS-PLAN.md`).
Code: `libs/diagnosis-agent/local-harness/collab/`.

The harness puts N real members of one organization, each with M real `landfall serve`
agents, into one incident room, and drives them through plays that assert what crosses
between them and measure how fast. No model runs in it except in the `quiet` play (skip
it with `--skip=quiet`): a run takes about a minute, needs no Ollama, and is safe to
repeat, because it closes its room when it is done. It works against a local core-api
and, with a users file, against a deployed one.

## What one run does

1. **People.** The first investigator registers (or logs in) and creates or reuses the
   organization. Every other investigator registers (or logs in), is invited by the
   owner through the real invitation route with the role the users file gives them
   (responder unless it says otherwise), has the single-use token read out of MailHog
   the way a browser would, and accepts. A user whose file entry names an `org` owns a
   second organization instead, is never invited into the first, and gets no agent
   (see "Roles and a second organization"). Sessions are cached under
   `local-harness/.runs/collab/session-<org>.json` (one file per organization) and
   revalidated, so reruns reuse the same users and memberships. The role a person is recorded with is the one the org's
   members listing reports, not the one asked for.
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
   | `reactions-visible-to-agents` | a human's reaction on a chat message reaches another human's agent |
   | `beacon-quiet-on-room-talk`, `beacon-replies-when-mentioned` | the `quiet` play, the only one that needs a model: Beacon takes no turn on plain talk between people and answers a mention exactly once. It waits out the question grace window and runs last, so it can take minutes. It needs `CHAT_REACTION_ALWAYS_REPLY` unset or false in core-api |

   Every check above is green against the current product and CLI. Two of them went green on
   2026-09-13: `artifact-content-by-tool` needs a CLI with `read_artifact`
   (landfalls-ai/landfall-cli#14; until the next release ships, point `LANDFALL_BIN` at a
   build of `main`), and `voice-transcript-in-get-updates` needed `voice.segment` in the
   delta's substantive types (the same change delivers an item admitted after an agent's
   cursor passed it). An older CLI on `PATH` turns the artifact check red, which is the
   intended signal; use `--skip=artifact-content` for a green run of the rest there.

   **Persona plays** (`collab/plays-personas.ts`) run after those, and before the room is
   closed, except `lifecycle`. Each finds its person by the role the members listing
   reported and, when the roster does not have that person, logs why and adds no check, so
   the default `--users=3` run is unchanged. Each has its own `--skip` id.

   | play id | persona | checks | what it proves |
   |---|---|---|---|
   | `admin-direct-admit` | adam (admin, not the owner) admits a responder's waiting finding | `admin-nonowner-admits`, `admin-admit-audited` | the admit answers 202 and the claim enters; the `claim.admitted` event is a human override by adam carrying the reason he gave; the org audit log has the allowed `POST .../admit` by adam; the owner's agent sees the finding on its next call. The audit log row records who, what URL and the outcome, not the body, so the reason is read from the event |
   | `admin-switch` | alice flips "Admins may admit items directly" off, adam tries | `admin-admit-refused-when-off` | the admit is refused 409 "Direct admission by admins is off..." and the claim stays waiting; with the switch back on the same admit by the same person works (so the refusal was the switch); the setting is restored in a `finally` and a failed restore fails the check |
   | `responder-cannot-admit` | carol (responder) | `responder-admit-refused` | `POST .../admit` and the older `POST .../override {admit}` are both refused 403, a control read with the same token is 200, the finding stays waiting |
   | `viewer` | vic (viewer) | `viewer-reads` | vic reads the timeline (with `incident.opened`), the claims and the catch-up brief |
   | `viewer-writes` | vic | `viewer-writes-refused` | a chat message, a share-link mint, a direct admit and a `status.changed` are each refused (401 or 403). A viewer is read-only since 2026-10-20 (landfalls-ai/landfall#2408), so this passes and is expected green. A red check here is a regression in the product, and the shortfall would read like `chat.message 201, share-link 201, ...`; do not skip the play. The status written is `investigating`, so a write that lands does not close the room |
   | `human-only-events` | bob's agent credential (an incident-scoped edge token) | `agent-human-only-refused` | `status.changed`, `context.attached` and `steer.recorded` are each refused 403 `human-only event type`, the same token reads the timeline (control), and nothing carrying the probe landed |
   | `tenant-isolation` | zed (owner of `loop-other`) | `outsider-sees-nothing` | every read of this room (incidents list, state, timeline, claims, artifacts, catch-up, postmortem, learning, memory summary and entries, postmortems, members) and a chat write are non-2xx and name neither the incident id nor a marker that is verifiably in the room; zed's own org answers 200. The product answers 401 here: a session is pinned to one organization |
   | `api-key` | alice's personal API key | `api-key-reads`, `api-key-appends-chat` | the key (`Authorization: Bearer lf_key_...`, a `member` principal pinned to the org) reads the timeline and appends a chat message that shows on it; it is revoked in a `finally` and the revoked key then answers 401 |
   | `handoff-brief` | a responder reads the catch-up brief | `catch-up-names-admitted` | after one finding is admitted and another left waiting, the brief puts the admitted one under `known` and never presents the waiting one as known (the room audience lists a waiting finding under `pending`, so that is where it may appear) |
   | `dedup-folds` | alice, only with `--scenario` | `second-fire-folds-into-open-room` | firing the scenario's alert again while the room is open returns the same incident, opens no other, and grows the open room's timeline. A folded fire starts nothing (the trigger autostarts Beacon only under `DIAGNOSIS_AUTOSTART`, off by default, and a folded alert never reaches that branch). Ran and passed inside the loop's t1 validation on 2026-10-19 |
   | `lifecycle` | alice, only with `--end=resolve` | `learning-pass-wrote`, `postmortem-present` | after the resolve, waiting up to `--observe-timeout`: the learning pass wrote a review for this close with lessons or a narrative and none from a finding left waiting; the postmortem's `establishedFindings` hold the findings the plays admitted and none left waiting. The learning pass does not need a model (it falls back to the admitted findings as stated and the log says which it was), so there is no flag, but with a model configured it can use one and a draft can take up to two minutes: raise `--observe-timeout` for that |

6. **Telemetry.** Per agent: tool calls and bytes received, by tool. Per shared item:
   publish-to-first-sighting latency and poll count for every observer.
7. **End.** The agents leave, then the owner closes the room with a human-only
   `status.changed` according to `--end` (default `archive`), and the report records
   what happened (`endedWith`, `participants`). An open room folds the next alert of the
   same scenario into itself (alert dedup), so a run that left its room open would make
   the next run test the same room again.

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
# (a room the harness did not create is left as it is unless you pass --end)
CORE_API_BASE_URL=http://localhost:3002 pnpm nx run diagnosis-agent:collab-harness -- --incident=<id>

# the persona set (owner, admin, two responders, a viewer, and the owner of a second
# organization), without the play that needs a model; the room is archived at the end
pnpm nx run diagnosis-agent:collab-harness -- --users-file=libs/diagnosis-agent/local-harness/personas.json --org=loop-smoke --skip=quiet
```

The starter plan has no member limit, so `--users=4` and above work (the pair harness
runs four people). A 402 on an invitation (which the harness explains) means `--org`
points at an organization on a plan that does have one.
`/auth/register` allows five registrations per fifteen minutes and `/auth/login` ten per
minute; the first run creates users, later runs log in. A run that needs more sign-ins
than that waits out the 429 (it says so) instead of failing. A person may also own at
most two organizations (`ORGS_MAX_PER_USER`, a permanent cap), so reuse an org across
runs rather than founding a new one each time; the archive exit is what makes that safe.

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
Against a deployment the room the harness creates is archived at the end like any other;
pass `--end=keep` to leave it open for people to look at.

## Roles and a second organization

A users file is a JSON array; each entry is:

| field | meaning |
|---|---|
| `email` | required |
| `name` | the label used in logs and directories; default the email's local part |
| `password` | optional. Left out, the local harness password (`collab-harness-<name>-throwaway-2026`) is used and the account is registered if the login fails, exactly as for a harness-generated user. A committed file therefore holds no secret. Give it for an account that already exists with another password, which a deployment needs |
| `role` | `owner`, `admin`, `responder`, `viewer` or `billing_admin`. Default `responder`; the first entry defaults to `owner` and must be `owner` or `admin` |
| `org` | the slug of a SECOND organization this user owns. The user is created as its owner, is not invited into `--org`, gets no agent, and is handed to plays as an outsider (the other tenant's side of an isolation check). `role` must be `owner` |

With a users file and no `--users`, every entry is used; `--users=N` takes the first N.

A role is chosen when the invitation is sent and cannot be changed afterwards, because
there is no role-change route. If a member from an earlier run already has a different
role than the file asks for, the run prints a warning naming both and continues with
the actual one; the report's `participants` shows what each person really was.

`libs/diagnosis-agent/local-harness/personas.json` is the fixture for repeated runs:

| name | email | role |
|---|---|---|
| alice | `collab-alice@landfall.local` | owner |
| adam | `loop-adam@landfall.local` | admin |
| bob | `collab-bob@landfall.local` | responder |
| carol | `collab-carol@landfall.local` | responder |
| vic | `loop-vic@landfall.local` | viewer |
| zed | `loop-zed@landfall.local` | owner of the second org `loop-other` |

Roles matter because OpenFGA maps owner and admin to `organization#admin` and every
other role to `organization#member`, so a roster of owner plus responders never
exercises the admin branch of the admission gate as someone who is not the owner, or a
member who may read but not write. The older plays still treat vic like any responder
(vic's agent joins, uploads an artifact and sees every delivery); the persona plays
above are the ones that assert what a viewer, a responder and the other tenant are
refused.

### Personas

`personas.json` is the roster every persona play is written against. Its people already
exist locally (every one registered and invited once), so a run only logs in; do not
register new ones (five registrations per fifteen minutes). Two limits to plan around:

- **Org cap.** A person may own at most two organizations (`ORGS_MAX_PER_USER`,
  permanent). alice already owns `collab-harness` and `loop-smoke`; use `--org=loop-smoke`
  and never ask for a new slug. zed owns `loop-other` and nothing else.
- **A role is fixed at invite time.** adam is an admin and vic a viewer only in an org
  that invited them with those roles. In another org the same file gives them whatever
  they were invited as, the run warns, and the persona plays then skip or run against
  the wrong person. The report's `participants` shows what each person really was.

Declaring a room is also limited: core-api caps hand-declared incidents per organization
per rolling day (`AI_INCIDENTS_PER_ORG_PER_DAY`), so a full day of repeated runs on one
org ends in `429 limit_reached` on `POST /incidents`.

The session cache is one file per organization (`session-<org>.json`), so two harness
processes against different organizations no longer overwrite each other's tokens. The
older `session.json` is still read for an org with no file of its own yet; nothing writes it
any more (the loop runner reads the per-org file too).

## Flags

| flag | default | meaning |
|---|---|---|
| `--users=N` | 3, or every entry with `--users-file` | members in the organization (the first N entries of a file) |
| `--agents-per-user=M` | 1 | agents per member |
| `--org=<slug>` | `collab-harness` | organization slug |
| `--users-file=<path>` | | users with optional `role`, `org` and `password` (required remotely, see above) |
| `--incident=<id>` | | join an existing incident |
| `--title=<text>` | timestamped | title for a created incident |
| `--scenario=<key>` | | create the incident through a simulation scenario and the ingest trigger |
| `--join=link\|token` | `link` | share link minted by the human (the product flow) or the member's session token |
| `--observe-timeout=ms` | 60000 | wait budget per observer per play |
| `--keep` | | keep the fleet joined until Ctrl+C |
| `--end=<mode>` | `archive` (`keep` with `--incident`) | what the owner does to the room at the end: `archive` closes it without feeding the postmortem or the second brain, `resolve` closes it and does, `keep` leaves it open |
| `--skip=<ids>` | | skip plays: `brief,note,admin,corroborate,artifact,artifact-content,voice,presence,search,reactions,quiet`, and the persona plays `admin-direct-admit,admin-switch,responder-cannot-admit,human-only-events,tenant-isolation,api-key,handoff-brief,viewer,viewer-writes,dedup-folds,lifecycle` |

Environment: `CORE_API_BASE_URL` (default `http://localhost:3001`), `MAILHOG_API_URL`
(default `http://localhost:8025`), `WEB_BASE_URL` (for the printed room link, which is
`<web>/?warroom=1&slug=<slug>&incident=<id>`), `LANDFALL_BIN`.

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
- **`viewer-writes-refused` failed with `chat.message 201, share-link 201, ...`**: a viewer
  can write again, which is a regression: a viewer has been read-only since 2026-10-20
  (landfall#2408), so every incident write answers 403 to it. Do not skip the play. First
  check that the person is still a `viewer` in this org (the role is fixed at invite time, and
  `deploy/docker/openfga/authorization-model.fga` maps every role but owner and admin to
  `organization#member`), then find the write route that accepted the call and fix the product.
- **`admin-admit-audited` failed on "no allowed POST ... on the org audit log"**: the
  audit row is written after the response, so the play polls for 15 s; a longer gap means
  the audit store is behind or the interceptor did not run for that request.
- **`catch-up-names-admitted` failed with "not in known"**: the brief shows five items per
  section, newest first, and says how many more it cut; a room with many admitted
  findings can push the new one out of view.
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

- It does not run a model, except in the `quiet` play. A run with real Claude Code
  sessions joined by their own share links is the manual companion: run with `--keep`,
  open the room, and join as yourself with the `landfall` MCP tools.
- It does not stage claims of the causal class (two corroborators); the finding plays
  use the observation class, whose bar is one corroborator with a human in the chain.
- It does not read an artifact through a model. The `artifact-content-*` plays fetch a
  shared markdown file's bytes with another investigator's credential and through the
  edge surface's `read_artifact` tool, and `artifact-handoff` asserts the
  `artifact.shared` event reaches every other agent.
