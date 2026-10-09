# Addendum: live updates and the dual connection (2026-10-08)

**Operator request**: "We need to make sure that the widgets are updated in real time and there is a dual connection that the mods actually connect us to the room and we get live updates."

## What "live" means here (requirements)
- **FR-L1 Room to mod is push.** Room news reaches the mod through the daemon's realtime socket and `landfall watch`. No refresh loop is involved, and the latency target is under 2 s from the event's append to the band redraw. This already exists; the work is to measure it and keep it.
- **FR-L2 Widgets are live while you look at them.** An open `/wall` re-reads widget data every 15 s, the web canvas's default cadence (`useLiveWidgets` `intervalMs`). A widget-shaping event (a widget rendered, refreshed, failed, pinned or unpinned, an edge widget, the shared arrangement saved) re-reads the wall within 2 s. `/topology` follows the wall's events. `/lb` re-reads every 60 s (CloudWatch minutes). `/timeline` re-reads on any new event. `/incidents` and `/comms` re-read every 30 s. A failed refresh keeps the last good data and marks it stale, as the web does. Panes refresh only while they are open.
- **FR-L3 You can see it is live.** Every live pane ends with "live · updated Ns ago". When the room connection is not live, the band and the panes say "Reconnecting to the room…", and the status line's dot is hollow.
- **FR-L4 New widgets announce themselves.** When a widget lands on the wall, a toast says "New on the wall: <title>" (by whom, when known). Toasts are throttled to one per 10 s.
- **FR-L5 Dual connection.** The person's agent (the `landfall serve` MCP session) and the mod (the daemon's terminal reader, read through `landfall watch`) are in the same room, whichever way the person joined:
  - By pasting a link to the agent: works today (the daemon attaches the folder's terminal reader).
  - From the mod (`/incidents` → Enter, `landfall join --incident`): the agent must also end up in the room, with no extra step and no turn taken on the person's behalf. `landfall serve` adopts the room the daemon already holds for its workspace, through the daemon's link book and with no second redeem, on its next tool call (or when it notices the attach), and its MCP tools then work.
  - The mod shows both sides: the band header carries "agent ✓" or "agent not in the room"; `/room` lists "You: this session (Claude Code) · your agent: in the room".
- **FR-L6 Mod to room is live.** A vote, a line claim and a chart from the mod are visible in the web war room within 2 s, through the server's realtime push to the web.

## Contract additions (`landfall watch`, each `rooms[]` entry)
```jsonc
{
  "widgetSeq": 231,                         // newest seq of a widget-shaping event; 0 when none
  "newestWidget": { "seq": 231, "title": "5xx by target group", "type": "chart", "by": "bob" },  // when known
  "connection": "live",                     // existing: connecting | live | disconnected
  "lastEventAgoMs": 1200,                   // since the daemon last heard from the room (event or frame); omitted when unknown
  "agent": { "inRoom": true, "label": "claude-code", "sinceMs": 60000 }   // this workspace's agent reader (landfall serve) in this room
}
```

## Verification (live, not the stand-in)
Against a real local stack (Postgres, Redis, NATS, OpenFGA, Keycloak, and core-api on its own port), with a real Claude Code session running the mod and the web war room open in a headless browser:
1. Join from the agent (link): the mod lights up. Measure the time to the first band.
2. Join from the mod (`/incidents`): the agent's `get_brief` works with no paste. Both sides show as connected.
3. Room to mod: a chat message, a staged claim (the vote card), a new widget (the toast, and `/wall` updated) and a status change (status line and toast). Record append-to-redraw latency for each.
4. Widget data: change the source data. The open `/wall` shows the new value within 15 s, without input.
5. Mod to room: a vote (key 5), a line claim, and a chart (key 4). Each appears in the web war room. Record the latency.
6. Connection drop: stop the realtime gateway or core-api for 10 s. "Reconnecting" shows, then clears, and nothing is lost.
Records go in `verification-live.md` with screenshots.
