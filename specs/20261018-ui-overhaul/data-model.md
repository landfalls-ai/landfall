# Data model: UI overhaul

No database tables, migrations or timeline events change. The feature adds three pieces of
per-browser state and two optional query parameters on existing reads.

## Browser state (localStorage, best effort, try/catch on every access)

### Rail mode

| Field | Type | Notes |
|---|---|---|
| key | `landfall.railExpanded` (unchanged) | existing key kept so explicit choices survive |
| value | `'auto'` \| `'1'` \| `'0'` | `'1'` expanded, `'0'` collapsed (today's values); `'auto'` or a missing key means automatic |

Resolution (pure `resolveRailExpanded(stored, viewportWidth, inRoom)`):
- `'1'` → expanded, `'0'` → collapsed, regardless of width (explicit choice wins), except under 720 px
  where the rail is the phone bar.
- automatic → expanded when `viewportWidth >= 1280` and not in a room, or `viewportWidth >= 1600` in a
  room; collapsed otherwise.

### Room split

| Field | Type | Notes |
|---|---|---|
| key | `landfall.warroom.chatLayout` (unchanged) | |
| `ratio` | number in (0, 1) or null | chat share of the room body; null = default 0.36 |
| `width` | number or null | legacy px value, read once and converted to a ratio against the current room width |
| `collapsed` | boolean | unchanged |

Rules (pure `fitChatWidth(requestedPx, roomWidth)`): two-pane mode needs `roomWidth >= 880`; chat is
clamped to `[340, min(560, roomWidth - 420)]`. Below 880 px the saved value is ignored and the room
shows one pane at a time.

### Incident list view

Kept in the address, like the audit filter (`AuditLogPanel.tsx` `writeAuditFilterToUrl`):
`&filter=open|closed|all` (default `open`) and `&q=<text>`. Shareable and survives reloads.

## API query parameters (both optional; absence keeps today's behaviour)

| Endpoint | Param | Values | Effect |
|---|---|---|---|
| `GET /o/:slug/incidents` | `status` | `open` \| `closed` \| `all` | `closed`: status is one of `ENDED_INCIDENT_STATUSES` (resolved, closed, mitigated, recovered, done, archived; `@landfall/contracts`), case-insensitive; `open`: null or none of them; `all` or absent: no filter |
| `GET /o/:slug/incidents` | `q` | 1..120 chars | title contains q (case-insensitive), or number equals q when q is digits |
| `GET /o/:slug/audit` and `/audit/export` | `routine` | `hide` | excludes entries whose `targetId` ends with any of `ROUTINE_AUDIT_TARGET_SUFFIXES` (`/edge/presence/heartbeat`, `/edge/heartbeat`, `/edge/presence/leave`, `/widgets/data`, plus the cluster agent heartbeat path if audited under `/o/:slug`) |

Cursor semantics are unchanged: the incident cursor is still `number < cursor`, the audit cursor still
`(occurredAt, id)`; both filters only narrow the existing `where`.
