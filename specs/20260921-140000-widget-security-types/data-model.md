# Data model: security and topology widget types

Three additions to the closed widget catalog. Nothing here is a database shape: these are wire
contracts rendered by a card, validated by the hand-written closed validators in
`libs/widget-catalog/src/validate.ts`, exactly like the seven that exist.

## 0. What constrains these shapes

Read before proposing a field.

- **The validator is the security boundary and takes no dependency.** No zod here. Every field is
  checked explicitly, unknown top-level keys are rejected, and every string is rendered as text by
  the bodies. A shape whose validation cannot be written plainly is the wrong shape.
- **`libs/widget-catalog` cannot import `@landfall/contracts`.** The dependency runs the other way:
  contracts imports the catalog. So a node's or a finding's entity cannot be typed as `EntityRef`.
  It is re-declared structurally (`{ kind, id, label? }`) and hand-validated with the same rules, and
  the catalog states in a comment that `@landfall/contracts`'s `EntityRef` is the source of record
  for the vocabulary. A test asserts the two shapes stay compatible.
- **Every type is renderable from a data-only payload** posted by an edge agent, so no field may be
  something only the server could compute honestly.
- **Caps live in the validator, not in the renderer's hope.** `WIDGET_LIMITS` gains one entry per
  new collection.

## 1. `findings`

```ts
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type FindingStatus = 'active' | 'suppressed' | 'resolved';

export interface FindingItem {
  id: string;                    // the source's own id, rendered as text
  severity: FindingSeverity;
  title: string;
  resource?: WidgetEntityRef;    // absent for an account-wide finding
  firstSeen?: string;            // ISO-8601
  lastSeen?: string;             // ISO-8601
  status?: FindingStatus;        // default 'active'
  source?: string;               // "guardduty", "securityhub", "cortex-xdr"
  url?: string;                  // https only, validated
  count?: number;                // occurrences, when the source dedupes
  detail?: string;
  tags?: string[];               // ≤ 12
}

export interface FindingsData {
  items: FindingItem[];          // ≤ MAX_FINDINGS (200)
  /** Absent means "count them yourself"; present, it is what the SOURCE said. */
  counts?: { critical?: number; high?: number; medium?: number; low?: number; info?: number };
  /** Items whose firstSeen is at or after this are marked new. */
  newSince?: string;             // ISO-8601
  truncated?: boolean;
}
```

Decisions:

- **Severity is closed**, not a free string, because the renderer orders by it and colours by it.
  Sources disagree on their own vocabularies (Security Hub has `INFORMATIONAL`, GuardDuty scores
  1 to 8), so the mapping is the shaping step's job, not the renderer's.
- **`newSince` is a timestamp, not a per-item boolean.** A boolean would let a producer assert
  novelty the renderer cannot check. With a timestamp the card derives the marker from `firstSeen`
  and says what it compared against.
- **`counts` is optional and, when present, is the source's own total**, which may exceed `items`
  because of the cap. The card shows both: the counts row is the truth about the account, the list
  is what fits.
- Severity ordering is a pure exported function so the ordering is tested without rendering.

## 2. `events`

```ts
export type EventOutcome = 'success' | 'failure' | 'denied' | 'unknown';

export interface AuditActor {
  kind: 'user' | 'role' | 'service' | 'key' | 'unknown';
  id: string;
  label?: string;
}

export interface AuditEvent {
  t: string;                     // ISO-8601
  actor: AuditActor;
  action: string;                // "PutBucketPolicy", "workflow_run"
  target?: WidgetEntityRef;
  outcome?: EventOutcome;        // default 'unknown'
  sourceIp?: string;             // rendered as text, never resolved
  userAgent?: string;
  detail?: string;
  errorCode?: string;
}

export interface EventsData {
  events: AuditEvent[];          // ≤ MAX_AUDIT_EVENTS (500), newest first
  /** Actors appearing for the first time in the window, as the SOURCE determined. */
  firstSeenActors?: string[];    // ≤ 50, matched against actor.id
  truncated?: boolean;
  window?: { from: string; to: string };
}
```

Decisions:

- **`actor` is required and structured.** The whole reason this is not `logView` is that the actor
  is a value, not prose. `kind: 'unknown'` covers a source that will not say.
- **`firstSeenActors` is a list the producer asserts**, and the card says so in its wording ("first
  seen in this window"). The card cannot verify it from one payload, so it never claims more.
- **`sourceIp` is text.** No geolocation, no reverse lookup, no link. The card shows what the log
  said.
- Grouping by actor is a pure function over the events array, not a re-query.

## 3. `graph`

```ts
export interface GraphNode {
  id: string;                    // unique within the payload
  label: string;
  kind?: string;                 // entity-kind token, lower-case, for the badge
  tone?: Tone;
  entity?: WidgetEntityRef;      // enables cross-highlight and the resource link
  detail?: string;
  /** Draws the node as the subject of the card. At most one node may set it. */
  focus?: boolean;
}

export interface GraphEdge {
  from: string;                  // must name a node in `nodes`
  to: string;                    // must name a node in `nodes`
  label?: string;
  kind?: string;                 // "depends_on", "routes_to", "assumes"
  tone?: Tone;
  /** 'forward' (from → to), 'both', or 'none'. Default 'forward'. */
  direction?: 'forward' | 'both' | 'none';
}

export interface GraphData {
  nodes: GraphNode[];            // ≤ MAX_GRAPH_NODES (300)
  edges: GraphEdge[];            // ≤ MAX_GRAPH_EDGES (1000)
  /** Node id the layout centres on; overrides any node's own `focus`. */
  focus?: string;
  legend?: string;
}
```

Decisions:

- **Dangling edges are a validation error, not a render-time shrug.** A renderer that invents an
  endpoint draws a claim the data did not make.
- **No `layout` field.** The review proposed `'force' | 'layered' | 'radial'`. It is not in the
  contract, because a producer choosing a layout is a producer choosing how convincing its picture
  looks. The renderer decides, from the data: a graph with a focus lays out in ranks around it; one
  without lays out in a stable ring. Adding a producer-chosen layout later is additive.
- **No coordinates.** Same reason, more strongly: a payload carrying positions is a payload that can
  put two unrelated things next to each other.
- **`focus` may be given twice** (the top-level field and a node's own flag) because a data-only
  producer may find one more natural than the other. The top-level field wins; a payload with more
  than one flagged node is a validation error.

### Layout (renderer, not contract)

Deterministic, synchronous, dependency-free, and a pure function of `(nodes, edges, focus, width,
height)`, so the same payload lays out identically in a string-rendered test and in the browser.

1. **Rank.** Breadth-first from the focus over the undirected graph, but signed: a node reached by
   following an edge backwards ranks negative (upstream), forwards positive (downstream). No focus:
   rank by a stable in-degree ordering instead.
2. **Order within a rank.** Two barycentre passes, up then down, breaking ties by node id so the
   result never depends on input order. A fixed pass count, not convergence, so it always terminates.
3. **Place.** Ranks become columns across the width, positions within a rank spread down the height.
4. **Cap.** At most `GRAPH_RENDER_NODES` (60) are drawn, chosen by degree then by rank distance from
   the focus, and the card states how many are not shown. This is the world map's precedent
   (`MAX_GEO_SERIES` is 60 and it says "N more places not shown") rather than a new convention.

Width comes from `useMeasure` with the same fallback the world map uses, so a card that has not been
measured yet still renders a correct picture rather than an empty one.

## 4. `WidgetEntityRef`, the re-declared shape

```ts
/** Structurally `@landfall/contracts`'s `EntityRef`, which this lib cannot import
 *  (contracts depends on this package, not the other way round). Contracts owns the
 *  vocabulary; `entity-compat.spec.ts` asserts the two stay assignable. */
export interface WidgetEntityRef {
  kind: string;   // /^[a-z][a-z0-9_]*$/, ≤ 40
  id: string;     // 1..512
  label?: string; // ≤ 200
}
```

Relations are deliberately NOT carried here: a widget payload names one thing, and the relation
chain belongs to the incident record, which the resource page already reads.

## 5. What does not change

- No timeline event type is added; these are widget payloads inside `agent.widget.validated` and
  the edge share path, both of which already carry an opaque, validated `data` object.
- No change to `agent.widget.*` shapes, to the mutation guard, or to the render provenance.
- No existing type's contract changes. `WIDGET_TYPES` grows by three at the end, so the registration
  order check and the generated snapshot regenerate rather than conflict.
