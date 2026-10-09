# Quickstart: War-Room Chat and Context Upgrade

## Run locally

```bash
pnpm install && pnpm dev:up
pnpm nx run persistence:db:generate
pnpm prisma db execute --file libs/persistence/prisma/migrations/0068_war_room_context/migration.sql --schema libs/persistence/prisma/schema.prisma
PORT=3002 pnpm nx serve core-api      # the operator's own core-api runs on 3001
pnpm nx serve web
```

Set `ADMISSION_GATE_ENABLED=true` to exercise the staged-claim placeholder. Beacon runs against
local Ollama (`OLLAMA_MODEL=qwen3-coder:30b`) or the LAN box configured in `.env`.

## Phase 1: read the room (User Story 1)

1. Open any incident with history. The roster strip at the top of the chat shows you as present
   (round initials), Beacon (square mark, accent), any joined CLI agents (square ◆ in their
   owner's hue), and Sources.
2. Every row is left-aligned. Beacon findings show a confidence chip (observation, pattern match,
   supported by context, validated, ruled out) and citation chips; hover a query chip to see the
   query, click it to focus on the canvas.
3. Start an investigation: one row shows the steps as they complete; when the run ends it
   collapses to a summary. No typing pulse.
4. Resize the window to about 1100 px wide: the timer, Share and Start investigation stay
   visible.

Harness check: `pnpm nx run diagnosis-agent:local-harness -- --scenario=cache-stampede` now
includes `run-progress-row` (an `agent.step` exists between run start and end) and
`no-percentage-rendered` (a string-rendered stream contains no `%` next to a confidence).

## Phase 2: talk to each other (User Story 2)

1. Type `@` and pick a teammate, Beacon, or a joined agent. Shift+Enter adds a line.
2. Paste a screenshot: an attachment card appears and the artifact shows on the canvas wall.
3. Hover a message: reply, on it, confirmed, ruled out, pin. Replies indent under the root.
4. Two humans exchanging plain text get no Beacon reply; `@Beacon what changed?` gets one;
   a bare question gets one after the grace window if nobody answers.
5. Toggle "Beacon is listening" off in the roster: only direct mentions get replies.

Collab harness: `pnpm nx run diagnosis-agent:collab-harness -- --users=2` gains
`reactions-visible-to-agents` and `beacon-quiet-on-room-talk`.

## Phase 3: scope (User Story 3)

1. Under Settings → Investigation, save the instructions document (admin). A second save shows
   version 2 in the versions list; the audit log shows `instructions.changed`.
2. In a room, click `+` or type `@checkout` to attach an architecture component. The chip appears
   above the composer and in the context strip. From a CLI agent, `get_brief` shows
   `attachments`.
3. Start an investigation with "what do you suspect?" filled: the run row reads "focused by
   <you> on <text>".
4. Open an incident from an Alertmanager alert whose annotations carry `runbook_url`: the run
   row's first step says the runbook was read (or could not be).

## Phase 4: memory and change (User Story 4)

1. Resolve an incident: a "Remember this?" card lists up to three facts. Accept one with an
   expiry. Grandbo shows it linked to the incident.
2. Open a new incident for the same service and start an investigation: a related-incident card
   cites the resolved one. Mark it related.
3. With a GitHub connection whose mapping is pending, a change card lists merges in the window
   and offers "confirm mapping".
4. With the gate on, a CLI agent's finding shows as a muted placeholder until admitted.

## Tests

```bash
pnpm nx run warroom-ui:test
pnpm nx run context-frame:test
pnpm nx run core-api:test
NODE_OPTIONS=--max-old-space-size=4096 pnpm nx run core-api:test:integration -- --testPathPattern=web-presence
NODE_OPTIONS=--max-old-space-size=4096 pnpm nx run core-api:test:integration -- --testPathPattern=room-context
```

## Screenshots for the docs pages

Use the recipe in `page-layout-tokens-2026-09-21` memory: Playwright against the operator's
`:5173` with a fresh harness login token. Capture the roster strip, an agent row with chips, the
composer with attachment chips, the instructions settings page, and the memory proposal card, in
both themes.
