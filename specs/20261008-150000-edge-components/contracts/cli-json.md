# Contract: the CLI's JSON for the mod

Every command below prints **one JSON object on its last stdout line** and exits 0 even when it fails (`{"ok":false,"error":"<plain sentence>"}`), so the mod reads it with `core.js parseAnswer`. Errors are sentences a person can act on ("Your sign-in expired. Run landfall login."), never stack traces. All take `--host claude-code` (ignored where meaningless) and `--room <roomKey>` (default: the room this folder is attached to; when several, the first). Times are RFC 3339 UTC; ages are milliseconds.

`tone` everywhere is one of `critical | serious | warning | good | info | violet | neutral` (kit.js `TONE`).

## 1. `landfall watch` additions (G1)

Each `rooms[]` entry keeps every field it has today and gains:

```jsonc
{
  "votes": [                       // attention.votesAwaited, full list (today only the count rides)
    {
      "claimSeq": 212,
      "class": "finding",          // as the server names it
      "statement": "The 5xx rise starts at 15:45Z, the same bucket as the v2.3.1 deploy",
      "authoredBy": "bob",         // display name
      "authorIsAgent": true,
      "authorHuman": "bob",        // the human behind an agent author, when known
      "positionsSoFar": 1,
      "needed": 2,                 // positions the bar needs, when the server says; else omitted
      "shortfall": 1,
      "expiresInMs": 250000,       // omitted when the claim does not expire
      "stale": false,
      "evidence": "CloudWatch 5xxErrorRate · deploy record 15:48:59Z",  // short, when the claim carries refs; else omitted
      "mine": false                // true when the person (or their agent) authored it: the mod never offers it
    }
  ],
  "status": {
    // existing: status, severity, people[], beacon, theory, refreshing
    "people": [
      {
        // existing: name, you, here, browser, agents[]
        "latest": {                // the person's newest contribution to the shared context, or omitted
          "seq": 205,
          "text": "Rollback of web-edge v2.3.1 is ready; holding until eu-west-1 is read",
          "state": "admitted",     // staged | corroborated | contested | admitted | withdrawn | note
          "ageMs": 180000
        }
      }
    ],
    "beaconStep": { "text": "comparing 5xx per target group in us-east-1", "step": 6, "runSeq": 2 },   // while a run is live, else omitted
    "beaconConclusion": { "text": "origin-b in us-east-1c returns 5xx since 15:45Z", "seq": 233 },   // the latest concluded run's summary, else omitted
    "lines": [ { "line": "eu-west-1 5xx", "owner": "dave", "you": false, "ageMs": 60000 } ],          // claimed, unreleased lines
    "focus": "web-edge",           // steer.recorded focus, else omitted
    "scope": ["component:web-edge", "window:13:00Z-17:00Z"]   // context.attached items in short words, else omitted
  }
}
```

## 2. `landfall vote` (G1)

```
landfall vote --room <roomKey> --claim <seq> --position corroborate|contest [--reason "<text>"]
```
Records the position **as the person**: `POST /o/:slug/incidents/:id/claims/:seq/position` with the person's token and **no** `agentInstanceId`.
```json
{"ok":true,"claimSeq":212,"position":"corroborate","admitted":true}
{"ok":false,"error":"You authored this finding, so your position is already counted."}
```

## 3. `landfall incidents` (G2)

```
landfall incidents [--all]        # open incidents of the org the CLI is signed into; --all adds resolved in the last 24h
```
```json
{"ok":true,"org":"acme","incidents":[
  {"incidentId":"…","displayId":"172","title":"orders-db-replica-lag","slug":"acme","severity":"sev1","status":"open",
   "openedAt":"2026-10-08T15:49:00Z","ageMs":180000,"here":["dana"],"hereCount":1,"beacon":"starting",
   "joined":false,"roomKey":"","webUrl":"https://app.landfalls.ai/o/acme/incidents/…"}
]}
```
`joined`/`roomKey` come from the daemon's `rooms` op; `here` from presence when readable, else omitted.

```
landfall join --incident <incidentId>
```
Attaches this folder to the incident's room as `landfall join <share link>` does (same seat, same reader rules).
```json
{"ok":true,"roomKey":"…","displayId":"172","title":"orders-db-replica-lag"}
```

## 4. `landfall timeline` (G2)

```
landfall timeline --room <roomKey> [--before <seq>] [--limit 50] [--kind findings|status|beacon|people|all]
```
```json
{"ok":true,"events":[
  {"seq":201,"at":"2026-10-08T15:52:00Z","kind":"status","glyph":"▲","tone":"critical",
   "text":"Triggered by Datadog: 5xx over 2% for 5 minutes","who":"Datadog","detail":""}
],"hasMore":true}
```
`kind` buckets: `findings` (claim.*, edge.finding, agent.finding), `status` (incident.*, status.changed, severity.changed, stage.changed), `beacon` (agent.run.*, agent.step folded to the run), `people` (edge.participant.*, chat.message), `other`. Oldest first within the page.

## 5. `landfall wall` (G2)

```
landfall wall --room <roomKey>
```
The room's widgets in the shared arrangement, each with data resolved through the person's own session (the widgets data route the web app uses), so per-viewer credentials hold.
```json
{"ok":true,"sharedBy":"carol","windowMs":21600000,"widgets":[
  {"id":"w1","type":"chart","title":"5xx error rate","tone":"critical",
   "series":[{"label":"5xxErrorRate","points":[[1791472800000,0.2]]}],"markers":[{"atMs":1791481500000,"label":"web-edge v2.3.1"}],"threshold":2},
  {"id":"w2","type":"stat","title":"Healthy origins","tone":"warning","value":"4","unit":"/6","spark":[6,6,5,4]},
  {"id":"w3","type":"logView","title":"Logs · web-edge","lines":[{"level":"error","text":"upstream timeout pool=origin-b"}]},
  {"id":"w4","type":"graph","title":"Topology","nodes":[{"id":"cf","label":"cloudfront","tone":"warning"}],"edges":[{"from":"cf","to":"alb","trust":"confirmed"}]},
  {"id":"w5","type":"table","title":"…","columns":["…"],"rows":[["…"]]},
  {"id":"w6","type":"events","title":"…","events":[{"at":"…","actor":"…","action":"…","target":"…","outcome":"…"}]},
  {"id":"w7","type":"timeline","title":"…","items":[{"at":"…","label":"…","tone":"…"}]}
],"unavailable":[{"id":"w9","title":"…","reason":"needs a connection you cannot read"}]}
```
Widget fields follow `libs/widget-catalog/src/types.ts`, flattened to what a pane draws; unknown types pass through with `type` and `title` only.

## 6. `landfall lb` (G2)

```
landfall lb --room <roomKey> [--lb <name or arn>] [--minutes 60]
```
Runs the CloudWatch source's operations through the daemon's `query` op (the room's own connection and session).
```json
{"ok":true,"account":"…","region":"us-east-1","loadBalancers":[
  {"name":"web-edge-alb","arn":"…","healthy":4,"total":6,"targetGroups":[
    {"name":"web-edge-tg","port":8080,"protocol":"HTTP","healthCheck":"/healthz","targets":[
      {"id":"i-0a3f","zone":"us-east-1a","state":"healthy","reason":"","fiveXxPct":[0.2,0.3]}
    ]}],
   "healthyHostCount":[6,6,5,4],"minuteStartMs":1791478200000}
],"query":{"source":"cloudwatch","operation":"getMetricData","params":{}}}
```
`query` is the read `landfall chart --query` can re-run to share the view as a widget. With no ALB in scope: `{"ok":false,"error":"The room's AWS connection lists no Application Load Balancers in this region."}`.

## 7. `landfall lines` (G1)

```
landfall lines claim --room <roomKey> --line "<text>"
landfall lines release --room <roomKey> --line "<text>"
```
```json
{"ok":true,"line":"eu-west-1 5xx","owner":"you"}
```
(Listing rides on watch `status.lines`.)

## 8. `landfall comms` (G2)

```
landfall comms --room <roomKey>
```
```json
{"ok":true,"messages":[{"id":"…","state":"sent","channel":"slack","approvedBy":"carol","at":"…","text":"We are investigating elevated errors…"}]}
```
Read only. `state` is `draft | approved | sent | failed`.

## 9. `landfall brain` (G2)

```
landfall brain --room <roomKey> [--q "<text>"]
```
```json
{"ok":true,"matches":[{"title":"2026-08 cdn origin pool exhaustion","incident":"Landfall 91","fix":"rolled back web-edge and raised pool to 64","why":"same 5xx shape on origin-b","confidence":"established","webUrl":"…"}]}
```
When the CLI's token cannot reach org memory: `{"ok":false,"error":"The company second brain is not available to the CLI yet."}`.
