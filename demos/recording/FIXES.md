# What recording the demo broke, and how each was fixed

Rehearsing and recording the customer demo on app.landfalls.ai (2026-09-28 and 2026-09-29) was the
first time the whole product ran end to end, in production, with two people, two agents and live data.
It surfaced these problems. Every one listed under "Fixed" is merged to `dev` and deployed. The PR is
the record; this page is the map.

When a room misbehaves on camera, look here first: most symptoms below look like something else.

## How to diagnose a live room

- **Read the room's timeline, not the UI.** `GET /o/landfall/incidents/<id>/events?limit=500` as a
  signed-in member. Agent reads are `agent.query` (a refused read says `denied`), widget builds are
  `agent.widget.codegen`, `agent.widget.requested` and `agent.widget.failed` (with a `stage`), chat is
  `chat.message`. The recording tools read it through the signed-in browser seat (README, "Reading the
  room from a script").
- **"Failed to fetch" or `MissingAllowOriginHeader` in DevTools is almost always the edge's 429.** Caddy's
  per-address limit (`dynamic_api`, 60 requests per 10 s) answers without CORS headers, so the page can
  not read the status. Opening a room is about 40 GETs; one idle room is about 7 per 10 s; two browsers
  and two agents share one address.
- **The sandbox has its own limit:** 20 requests per 10 s per address. Server-side reads (widgets, Beacon,
  agents' `query_signals`) all come from the app box's one address.

## Fixed

### The sandbox and the scenario

| PR | What we saw | Cause | Fix |
| --- | --- | --- | --- |
| #2282 | A simulated incident had logs but no metrics, so no charts. | The hosted sandbox ran LocalStack 3.8 with `s3,ecs,logs,sts` only. | LocalStack 4.9 with `cloudwatch`, `mem_limit: 400m` (the app box is a 2 GB t4g.small). Terraform template updated. |
| (ops, 2026-09-29) | After a deploy the sandbox was back on LocalStack 3. | The fix lived in an override file; a full compose redeploy rendered the old template from SSM. | `/opt/landfall/docker-compose.yml` and SSM `/landfall-compose/dev/docker-compose-yml` (v20) now carry LocalStack 4.9 with CloudWatch; the override was removed. Survived a real deploy. |
| #2283 | (new) | The demo needed a realistic, long-running incident with a real fix. | `simulation:web-edge-demo:{seed,live,reset,status}`: a canary with `DB_POOL_MAX=0`, red herrings, a live feed, and recovery on a real S3 upload. |

### Deploys

| PR | What we saw | Cause | Fix |
| --- | --- | --- | --- |
| #2290 | #2288's deploy stopped after core-api. background-worker, realtime-gateway and trigger-ingest stayed on the old image, so Beacon kept the bug. | `staged-service-rollout.sh` checked readiness with `logs \| grep -q` under `pipefail`: `grep -q` exits on the first match and `logs` dies of SIGPIPE (141). | `grep -c` over the whole log. The rollout was finished by hand that time. |

### Beacon

| PR | What we saw | Cause | Fix |
| --- | --- | --- | --- |
| #2287 | "@Beacon ..." got "not addressed to Beacon" and no reply, although the composer tells people to write it. | `isDirectedAddress` only knew `CHAT_AGENT_MENTION` (`@agent`) and a leading "Beacon,". | `@Beacon` addresses Beacon, in both mirrored rules. |
| #2288 | Every Beacon chat reply: "AUTO-REPLY · NO MODEL / I hit an error answering that". Worker log: `z.toJSONSchema is not a function`. | Beacon's engine needs zod v4; the runtime image resolved an older zod. | Beacon's engine gets its own zod v4 in the runtime image. |
| #2293 | Beacon read nothing in production: 7 of 7 reads `agent.query denied`. | Beacon named the resource (`E123ABC`) where the scope expects the read slot (`cloudwatch/query`). | The denial names the slot, the scope line explains it, and each card has a widget budget. The guard is unchanged. |
| #2295 | Beacon's first live wall stopped at `build`: `agent.widget.failed "wabt toolkit unavailable: init is not a function"`. | The core-api runtime image did not install `wabt`. | The image installs it, and the image build now checks for it. |
| #2299 | Widgets rendered, but every chart said "The source could not be read: ... GetMetricStatistics: 'NoneType' object is not iterable". | A widget did not re-run the read it was built from. It fell back to `GetMetricStatistics` with a 2024 window. | A widget re-runs the read it shows, in a window near now. |

### The room (web and Edge)

| PR | What we saw | Cause | Fix |
| --- | --- | --- | --- |
| #2289 | The room read "jhonny@landfalls.ai shared a new arrangement". | Five server paths fell back to the full email when there was no display name. | The email's local part, as every other surface already did. The audit log keeps full addresses. |
| #2292 | Both markdown cards on the canvas read "Could not open this artifact: Failed to fetch". | The edge's 429 on the tail of a room load, unreadable without CORS headers. | A GET the edge refused for rate is sent again (1, 3, 7 s with jitter, honouring Retry-After). Writes are never retried. |
| #2294 | Typing "@pick" found nobody; only Beacon and entities were offered. | `RoomPanel` never passed `people` or `agents` to the composer. | The picker offers the people and agents in the room, named like the room bar names them. |
| #2296 | A message vanished: the composer emptied, no error, nothing in the timeline. | The edge refused the POST (429). The composer cleared the draft before the send settled, and no host showed the send's error. | A refused message is shown and put back in the composer. |
| #2297 | One tab made about 50 requests per 10 s, a third refused; realtime never came back without a reload. | The socket's handshake reused the token from when the room opened. After a gateway restart (every deploy) a tab past its token's hour was refused, and Socket.IO does not reconnect after a middleware refusal. | The handshake reads the current token; a refused handshake reconnects with backoff. |
| #2298 | #2292's retries deepened an overload when refusals were sustained. | Each refused poll came back three more times. | One retry budget per page: 8 retries per 10 s across every request. |

### Demo polish and room trust (found by stress-testing the script against the code)

- **#2284**: a Declare dialog with title and severity (and an audited severity change); any suggestion
  can be recorded as applied outside Landfall, from chat or the canvas; honest comms; a readable
  postmortem.
- **#2285**:
  - Attaching a source scopes the agents' catalog instead of emptying it.
  - Your own wall arrangement always wins over a later share.
  - The admission gate holds for vote requests.
  - Beacon's claims read as statements, and its suggestions come only from grounded diagnosis.
  - "Ruled out" and the resolve note reach agents.
- **CLI pins #2286 (v0.8.14) and #2291 (v0.8.15)**: on v0.8.14, Codex shared an "Established"
  finding nobody had asked for. v0.8.15 (landfall-cli#37) shares only what its person asks for and
  offers the rest in one line. Moving the pin is the four-part edit CLAUDE.md describes.

## Still open (seen during the takes, not fixed)

- **The manager connector refuses any answer that contains a UUID-shaped string** (found 2026-09-29, 22:30 UTC,
  asking through the real connector). `get_manager_brief` and every `query_org_memory` call fail with
  "redaction violation: serialized tool result contains a UUID-shaped string". The guard throws away the whole
  answer when a finding quotes an AWS request ID, or when a memory subject is labelled with an incident UUID
  ("OTHER: INCIDENT-01A0EC8C-..." on the Grandbo page). For the landfall organization this breaks the manager
  brief and memory search, the heart of "status without interrupting anyone".
  - Claude falls back to `get_investigation_summary`. That summary does not mark what is admitted, and in room
    167 it presented a finding still waiting for a vote as "known for sure" and left out the admitted one.
  - `read_shared_context` ("who did what") and `get_incident_status` still work.
  - The fix belongs in the redaction step: redact the UUID-shaped token inside the text instead of refusing the
    result. The `get_investigation_summary` fallback also needs the admitted versus waiting labels the brief
    already carries. Traces are in `~/.landfall-demo/manager/runs/`.
- **The CLI digest labels a note as `edge.finding`** (seen in Codex's hook output at 09:54:44 on take 2). A
  viewer reads it as a finding that reached another agent before it was admitted. It was a note, which is
  allowed. The fix is in `landfalls-ai/landfall-cli`: print notes as `note`.

- **The edge limit itself.** #2292 and #2298 soften it; nothing changes Caddy's header-less 429. A
  voice-token POST refused on page load leaves that page out of the voice conversation silently (the
  mic button reads "Join the voice conversation"). Writes are not retried, by design. The rate-limit
  decision is the operator's.
- **Concurrent Beacon widget builds lose the append race.** One card can stay on "building" for good.
  Its info panel then says "State: building...". Keep that panel off camera.
- **Memory card Edit fields collapse to 21 px.** Editing a proposed fact on the "Remember this?" card is
  unusable; use Accept and Reject.
- **Voice consent rows.** Every join adds "Voice recording started, with consent", duplicated, and it
  claims recording while audio capture is off on production (`VOICE_AUDIO_ENABLED` unset).
- **"~" pairs render as strikethrough** in chat markdown.
- **The filtered room bar overlaps "scoped" with Beacon's chip.**
- **Agent-drawn cards are snapshots.** A graph an agent drew (the origin topology) does not refresh after
  the fix; the live widgets do.
