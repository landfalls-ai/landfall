# Contract: the CLI's JSON for the mod

Every command below prints **one JSON object on its last stdout line** and exits 0 even when it fails (`{"ok":false,"error":"<plain sentence>"}`), so the mod reads it with `core.js parseAnswer`. Errors are sentences a person can act on ("Your sign-in expired. Run landfall login."), never stack traces. All take `--host claude-code` (ignored where meaningless) and `--room <roomKey>` (default: the room this folder is attached to; when several, the first). Times are RFC 3339 UTC; ages are milliseconds.

`tone` everywhere is one of `critical | serious | warning | good | info | violet | neutral` (kit.js `TONE`).

**This file records the JSON the Go CLI really prints** (`landfalls-ai/landfall-cli`, `internal/cli/{watch,vote,lines,incidents,joinincident,timeline,wall,lb,comms,brain}.go` and `internal/narrate`), reconciled with the code on 2026-10-08 after the read commands and the mod panes were built by different streams. Where the code and this file differ, the code is the truth and this file is the bug. Two conventions hold throughout:

- A field marked "omitted when …" is left out of the object, never sent as `""` or `null`.
- Go writes an empty list it never filled as `null`, not `[]` (for example a load balancer with no target groups has `"targetGroups":null`, a chart with no series `"series":null`). A reader treats `null` and a missing list as empty.

## 1. `landfall watch` additions (G1)

Each `rooms[]` entry keeps every field it has today and gains:

```jsonc
{
  "votes": [                       // attention.votesAwaited, full list (at most 20), server urgency order; always present, `[]` when nothing waits
    {
      "claimSeq": 212,
      "class": "finding",          // as the server names it; omitted when empty
      "statement": "The 5xx rise starts at 15:45Z, the same bucket as the v2.3.1 deploy",
      "authoredBy": "bob",         // display name; omitted when unknown
      "authorIsAgent": true,
      "authorHuman": "bob",        // the human behind an agent author, when known
      "positionsSoFar": 1,
      "needed": 2,                 // positions the bar needs, when the server says; else omitted
      "shortfall": 1,              // omitted unless that is what the claim is short of
      "expiresInMs": 250000,       // omitted when the claim does not expire
      "stale": false,
      "evidence": "CloudWatch 5xxErrorRate · deploy record 15:48:59Z",  // short, when the claim carries refs; else omitted
      "mine": false                // true when the person (or their agent) authored it: the mod never offers it
    }
  ],
  "status": {
    // existing: status, severity, people[], beacon, theory, refreshing (each omitted when empty)
    "people": [
      {
        // existing: name, you (omitted when false), here, browser (omitted when false),
        // agents[] ({tool, label?, here, doing?})
        "latest": {                // the person's newest contribution to the shared context, or omitted
          "seq": 205,
          "text": "Rollback of web-edge v2.3.1 is ready; holding until eu-west-1 is read",
          "state": "admitted",     // staged | corroborated | contested | admitted | withdrawn | note
          "ageMs": 180000          // omitted when unknown
        }
      }
    ],
    "beaconStep": { "text": "comparing 5xx per target group in us-east-1", "step": 6, "runSeq": 2 },   // while a run is live, else omitted
    "beaconConclusion": { "text": "origin-b in us-east-1c returns 5xx since 15:45Z", "seq": 233 },   // the latest concluded run's summary, else omitted
    "lines": [                     // held lines, read from the server's own list; omitted when none
      { "claimId": "c1", "label": "eu-west-1 5xx", "lineKey": "eu-west-1-5xx", "owner": "dave", "you": false, "ageMs": 60000 }
    ],                             // `you` omitted when false, `ageMs` when unknown
    "focus": "web-edge",           // steer.recorded focus, else omitted
    "scope": ["component:web-edge", "window:13:00Z-17:00Z"]   // context.attached items in short words, else omitted
  }
}
```

## 2. `landfall vote` (G1)

```
landfall vote --room <roomKey> --claim <seq> --position corroborate|contest [--reason "<text>"]
```
Records the position **as the person**: `POST /o/:slug/incidents/:id/claims/:seq/position` with the person's own sign-in, or with the room's session only when that session is the person (a guest who joined under their own name, or a link whose subject is the person), and **no** `agentInstanceId`.
```json
{"ok":true,"claimSeq":212,"position":"corroborate","admitted":true}
{"ok":true,"claimSeq":212,"position":"corroborate","admitted":false,"note":"You joined as a guest, so your vote counts as a person's but not as a member's."}
{"ok":false,"error":"You authored this finding, so your position is already counted."}
```
`note` is present only for a guest's recorded vote. The mod appends it to the toast.

## 3. `landfall incidents` (G2)

```
landfall incidents [--status open|closed|all | --closed | --all] [--q <text>]
# open incidents of the org the CLI is signed into (the default, sent as status=open);
# --closed or --all for the other views; --q searches title, or number when all digits (at most 120 characters)
```
```json
{"ok":true,"org":"acme","status":"open","incidents":[
  {"incidentId":"…","displayId":"172","title":"orders-db-replica-lag","slug":"acme","severity":"sev1","status":"open",
   "openedAt":"2026-10-08T15:49:00Z","ageMs":180000,"joined":false,"roomKey":"",
   "webUrl":"https://app.landfalls.ai/o/acme/incidents/…"},
  {"incidentId":"…","displayId":"168","title":"cloudfront-5xx-high","slug":"acme","severity":"sev2","status":"investigating",
   "openedAt":"2026-10-08T15:20:00Z","ageMs":1920000,"joined":true,"roomKey":"rk1",
   "here":["dana"],"hereCount":1,"beacon":"investigating","webUrl":"…"},
  {"incidentId":"…","displayId":"180","title":"cascade-demo","slug":"acme","severity":"sev2","status":"open",
   "openedAt":"…","ageMs":120000,"joined":false,"roomKey":"","practice":true,"webUrl":"…"}
],"truncated":true}
```
- Since landfall-cli #52 (2026-10-18) the view and the search are sent to the server (`GET /o/:slug/incidents?status=&q=`, `specs/20261018-ui-overhaul/contracts/api-query-params.md`) and applied again locally, so an older server that ignores them prints the same rows. Ended means the server's set (`resolved`, `closed`, `mitigated`, `recovered`, `done`, `archived`, any case). The answer echoes `status`, and `q` when searching. A bad flag (two views, an unknown status, a search over 120 characters) is `{"ok":false,"error":"…"}` with exit 0. `--all` used to mean open plus resolved in the last 24 hours; it now means every incident.
- `severity` and `status` are lowercased. `ageMs` is omitted when the server sent no creation time.
- `joined`/`roomKey` come from the daemon's `rooms` op. `here`, `hereCount` and `beacon` are present **only for rooms this checkout is in** (from the daemon, never one read per incident: that burst trips the deployed per-IP rate limit); `beacon` is omitted when the daemon has seen no run.
- `practice: true` marks a simulated (synthetic) incident; omitted otherwise.
- `truncated: true` when the list was cut at two pages of 200; omitted otherwise.
- Order: the rooms this checkout is in, then unjoined SEV1s, then newest.

```
landfall join --incident <incidentId>
```
Mints a share link with the person's sign-in (the web app's share dialog) and redeems it through the daemon's link book, exactly as `landfall join <share link>` does (same seat, same reader rules); the folder is attached as the person's terminal reader.
```json
{"ok":true,"roomKey":"…","incidentId":"…","displayId":"172","title":"orders-db-replica-lag","link":"https://app.landfalls.ai/j/…"}
```
`link` is the link this machine redeemed: handed to this session's agent (`join_war_room`), it joins with the same session instead of redeeming again. The mod does not need it.

## 4. `landfall timeline` (G2)

```
landfall timeline --room <roomKey> [--before <seq>] [--limit 50] [--kind findings|status|beacon|people|other|all]
```
`--limit` defaults to 50 and is capped at 200.
```json
{"ok":true,"events":[
  {"seq":201,"at":"2026-10-08T15:52:00Z","kind":"status","type":"incident.triggered","glyph":"▲","tone":"critical",
   "text":"Triggered by Datadog: 5xx over 2% for 5 minutes","who":"Datadog","detail":""},
  {"seq":204,"at":"2026-10-08T15:53:20Z","kind":"beacon","type":"agent.step","glyph":"◎","tone":"violet",
   "text":"comparing 5xx per target group","who":"Beacon","detail":"step 6, latest of 6 steps"}
],"hasMore":true,"oldestSeq":201}
```
- `type` is the server's event type. `kind` buckets it: `findings` (claim.*, edge.finding, agent.finding, agent.hypothesis.raised, context.flagged*, context.voted), `status` (incident.*, status.changed, severity.changed, severity.proposed, stage.changed, trigger.recovered), `beacon` (agent.run.*, agent.step), `people` (edge.participant.*, chat.message, chat.reaction), `other`.
- Each Beacon run's `agent.step` rows fold into its newest one; `detail` says which step and how many it stands for. Bookkeeping rows (widget build steps, ticket redeems, layout saves, presence, heartbeats) are left out of every view.
- Oldest first within the page. `oldestSeq` is the first row's seq (omitted when the page is empty): pass it as `--before` to read further back. `hasMore` is false only when the start of the timeline was read.

## 5. `landfall wall` (G2)

```
landfall wall --room <roomKey>
```
The room's widgets (folded from the timeline's `agent.widget.*` events, failed ones left out) in the shared arrangement (the latest `canvas.layout.saved` with scope `shared`; widgets it does not name follow in build order). A widget whose data is on the timeline is drawn from it; a query-backed one is re-executed through the credential wall (`POST …/widgets/data`) **with the person's own sign-in**, never the room's session, so per-viewer credentials hold. At most 40 widgets are read.
```json
{"ok":true,"sharedBy":"carol","windowMs":21600000,"widgets":[
  {"id":"w1","type":"chart","title":"5xx error rate","tone":"critical","unit":"%",
   "series":[{"label":"5xxErrorRate","unit":"%","points":[[1791472800000,0.2]]}],
   "markers":[{"atMs":1791481500000,"label":"web-edge v2.3.1"}],"threshold":2},
  {"id":"w2","type":"stat","title":"Healthy origins","value":"4","unit":"/6","tone":"warning",
   "trend":"down","delta":-2,"deltaLabel":"↓ 2","baselineLabel":"6 an hour ago","spark":[6,6,5,4]},
  {"id":"w3","type":"logView","title":"Logs · web-edge","lines":[{"level":"error","text":"upstream timeout pool=origin-b","at":"2026-10-08T15:30:02Z"}]},
  {"id":"w4","type":"graph","title":"Topology","focus":"alb",
   "nodes":[{"id":"cf","label":"cloudfront","tone":"warning","kind":"cdn","trust":"confirmed"}],
   "edges":[{"from":"cf","to":"alb","trust":"confirmed","label":"routes_to","tone":"warning","direction":"forward"}]},
  {"id":"w5","type":"table","title":"Target groups","columns":["Host","Errors"],"rows":[["a","3"]]},
  {"id":"w6","type":"events","title":"Audit","events":[{"at":"2026-10-08T15:00:00Z","actor":"deploy-bot","action":"UpdateService","target":"web-edge","outcome":"success"}]},
  {"id":"w7","type":"timeline","title":"What happened","items":[{"at":"2026-10-08T15:31:00Z","label":"Alarm 5xx over 2%","tone":"critical"}]},
  {"id":"w8","type":"geo","title":"5xx by region","points":[{"place":"us-east-1","label":"N. Virginia","value":34,"unit":"%","tone":"critical"}]},
  {"id":"w9","type":"codeFinding","title":"Pool size","repo":"acme/web-edge","path":"src/pool.ts",
   "permalink":"https://github.com/acme/web-edge/blob/abc123/src/pool.ts#L41-L43","startLine":41,"lines":["export const POOL = {","  max: 16,","}"]},
  {"id":"w10","type":"chart","title":"p99 latency","empty":true},
  {"id":"w11","type":"hologram","title":"Future"}
],"unavailable":[{"id":"w12","type":"chart","title":"RDS replica lag","reason":"needs a connection you cannot read"}],
"totalWidgets":46}
```
Per type (from `libs/widget-catalog/src/types.ts`, flattened to what a pane draws):

| type | fields beside `id`, `type`, `title` |
|---|---|
| any | `empty: true` and nothing else when the widget carries no data object (still pending, or executed without one) |
| `chart` | `series[]` `{label, points: [[ms, v], …] (at most 240, thinned evenly), unit?}`; `markers[]` `{atMs, label}` (omitted when none); `threshold` (the first threshold's value) and `tone` (its tone), each omitted when absent; `unit` (the y axis's) |
| `stat` | `value` (a string, formatted to the widget's `decimals`); `unit`, `tone`, `trend` (`up`/`down`/`flat`), `delta` (a number), `deltaLabel`, `baselineLabel`, `spark[]`, each omitted when absent |
| `logView` | `lines[]` `{level, text, at?}` (at most 50) |
| `graph` | `nodes[]` `{id, label, tone?, kind?, trust?}` (at most 60; `kind` is the node's entity kind when it names one, else its own); `edges[]` `{from, to, trust?, label?, tone?, direction?}`; `focus?` |
| `table` | `columns[]` (labels, strings); `rows[][]` (cells as text, at most 50 rows) |
| `events` | `events[]` `{at, actor, action, target?, outcome?}` (actor and target by label, else id; at most 60) |
| `timeline` | `items[]` `{at, label, tone?}` (at most 60) |
| `geo` | `points[]` `{place, label?, value?, unit?, tone?}` (at most 60) |
| `codeFinding` | `repo` (`owner/repo`), `path?`, `permalink?`, `startLine?`, `lines[]` (at most 50) |
| unknown | nothing more |

Top level: `unavailable[]` `{id, type, title, reason}` names each query-backed widget the person cannot read (not signed in, signed in to another organization, an expired sign-in, or the widget's own refusal), always present; `sharedBy` is the display name on the shared arrangement, omitted when there is none; `windowMs` is the data window, omitted when nothing was resolved; `totalWidgets` is present only when the wall holds more widgets than the 40 read, and counts every non-failed widget.

## 6. `landfall lb` (G2)

```
landfall lb --room <roomKey> [--lb <name or arn>] [--minutes 60]
```
Runs the CloudWatch source's operations through the daemon's `query` op (the room's own connection and session): `listLoadBalancers`, `listTargetGroups`, one `describeTargetHealth` per target group, and one `getMetricData` (`AWS/ApplicationELB`, period 60: `HealthyHostCount` Average, `HTTPCode_Target_5XX_Count` Sum and `RequestCount` Sum, each per target group). `--minutes` defaults to 60 and is capped at 360. Only Application Load Balancers are read, at most 3, with at most 12 target groups and 50 targets per group.

**CloudWatch publishes ALB metrics per load balancer, target group and zone, never per target, so 5xx is per target group** (`"fiveXxBy":"targetGroup"`). A target carries health only.
```json
{"ok":true,"account":"123456789012","region":"us-east-1","minutes":5,"fiveXxBy":"targetGroup","loadBalancers":[
  {"name":"web-edge-alb","arn":"arn:aws:elasticloadbalancing:…:loadbalancer/app/web-edge-alb/…","scheme":"internet-facing","state":"active",
   "healthy":1,"total":2,"zones":["us-east-1a","us-east-1c"],"minuteStartMs":1791474900000,
   "healthyHostCount":[null,null,2,1,null],
   "targetGroups":[
    {"name":"web-edge-tg","arn":"…:targetgroup/web-edge-tg/…","protocol":"HTTP","port":8080,"healthCheck":"/healthz",
     "targets":[
       {"id":"i-0a3f","zone":"us-east-1a","state":"healthy","reason":"","port":8080},
       {"id":"i-0c3f","zone":"us-east-1c","state":"unhealthy","reason":"Target.ResponseCodeMismatch","port":8080,
        "detail":"Health checks failed with these codes: [502]"}
     ],
     "healthyHostCount":[null,null,2,1,null],
     "fiveXx":[0,0,0,5,0],
     "requests":[0,0,100,50,0],
     "fiveXxPct":[null,null,0,10,null]}
   ]}
],"query":{"source":"cloudwatch","operation":"getMetricData","params":{"MetricDataQueries":[…],"StartTime":"…","EndTime":"…","ScanBy":"TimestampAscending"},
  "title":"5xx per target group · web-edge-alb"}}
```
- Per-minute arrays are `minutes` long from `minuteStartMs`. A missing minute is `0` for a count (`fiveXx`, `requests`) and `null` for a gauge (`healthyHostCount`) or a share (`fiveXxPct` is `null` for a minute with no requests). The load balancer's `healthyHostCount` sums its groups'.
- A target: `id`, `zone`, `state`, `reason` (may be `""`), `port` and `detail` (the health description, one line) when known. Targets are sorted by zone, then id.
- A target group: `port` and `healthCheck` omitted when absent. `healthUnavailable` (a sentence) when its health could not be read; its `targets` is then `[]`.
- Top level: `truncated: true` when load balancers or target groups were cut; `metricsUnavailable` (a sentence) when the metric read failed, in which case each group's `fiveXx`, `requests` and `healthyHostCount` are `[]`, its `fiveXxPct` is all `null`, and the load balancer's `healthyHostCount` is all `null`.
- `query` is the 5xx read, with its `title`: `landfall chart --query` re-runs it to share the view as a widget.

Refusals: `{"ok":false,"error":"The room's AWS connection lists no Application Load Balancers in this region."}`, `"The room's AWS connection has no Application Load Balancer named <name>."`, `"The room has no AWS connection that can read load balancers."`, `"The room's AWS connection is not allowed to read load balancers."`, `"The room's AWS connection could not read load balancers. Try again shortly."`.

## 7. `landfall lines` (G1, as amended by review finding 5)

```
landfall lines claim   --room <roomKey> --label "<text>"
landfall lines release --room <roomKey> --claim <claimId>
```
As the person (the server refuses an agent actor). The line key is derived from the label: lowercase letters and digits, every other run one `-` ("eu-west-1 5xx" is `eu-west-1-5xx`), so two people claiming the same words claim the same line.
```json
{"ok":true,"claimId":"c3","lineKey":"eu-west-1-5xx","label":"eu-west-1 5xx"}
{"ok":false,"error":"dave already holds this line. Help them, or claim another.","heldBy":"dave","claimId":"c1","lineKey":"eu-west-1-5xx"}
{"ok":true}
{"ok":true,"note":"That line was already released."}
```
(Listing rides on watch `status.lines`.)

## 8. `landfall comms` (G2)

```
landfall comms --room <roomKey>
```
```json
{"ok":true,"messages":[
  {"id":"m2","state":"draft","channel":"email:cto@acme.test","kind":"milestone","text":"Mitigation in progress."},
  {"id":"m1","state":"sent","channel":"slack","kind":"status-update","text":"We are investigating elevated errors.","approvedBy":"carol","simulated":true}
]}
```
Read only. Newest first. `state` is `draft | approved | sent | failed`. `kind` is the server's message kind. `approvedBy` is the display name the approval recorded, omitted until approved. `simulated: true` when the room only simulated the send; omitted otherwise. The server keeps no time per message, so there is no `at`.

## 9. `landfall brain` (G2)

```
landfall brain --room <roomKey> [--q "<text>"]
```
With no `--q`, the room's own session reads the entries the server picks for the incident (`GET …/incidents/:id/memory`). With `--q`, the person's own sign-in reads the organization's entries (`GET /o/:slug/memory/entries`), matched word by word against title, summary, subject and tags; deleted entries are left out. At most 10 matches.
```json
{"ok":true,"matches":[
  {"title":"cdn origin pool exhaustion","summary":"Rolled back web-edge and raised the pool to 64.","confidence":"established",
   "incident":"Acme 91","incidents":["Acme 91","Acme 95"],"kind":"lesson","maturity":"settled","id":"e1"},
  {"title":"dns ttl","confidence":"unconfirmed","id":"e2","status":"conflicted"}
]}
```
Only fields an entry really carries are mapped; there is no `fix`, `why` or `webUrl`. `summary`, `confidence`, `kind`, `maturity` and `id` are omitted when absent. `incidents` lists where the entry came from and `incident` is its first; both omitted when none. With `--q` they are display ids ("Acme 91"); without, they are the entry's `sourceIncidentIds`, which may be opaque ids (the mod then shows a count). `status` is present only when the entry is not `active` (for example `conflicted`).

When the CLI's token cannot reach org memory: `{"ok":false,"error":"The company second brain is not available to the CLI yet."}`. A search without a sign-in: `{"ok":false,"error":"Sign in to search the company second brain: run landfall login."}`.

## Live fields (see live.md)
`landfall watch` rooms also carry `widgetSeq`, `newestWidget {seq,title,type,by}`, `lastEventAgoMs` and `agent {inRoom,label,sinceMs}`, and rooms are ordered with the current room first (the room this session's agent is in, then open before resolved, then newest).
