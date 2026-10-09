# Data model: audit-trail and topology widget types

Two additions to the closed widget catalog, revised after the senior design review. Nothing here is
a database shape: these are wire contracts rendered by a card and validated by the hand-written
closed validators in `libs/widget-catalog/src/validate.ts`, exactly like the seven that exist.

`findings` was in the first draft and is not here. Research R4 records the three blockers.

## 0. What constrains these shapes

Read before proposing a field.

- **The validator is the security boundary and takes no dependency.** No zod here. Every field is
  checked explicitly, unknown top-level keys are rejected, and every string is rendered as text by
  the bodies. A shape whose validation cannot be written plainly is the wrong shape.
- **`libs/widget-catalog` cannot import `@landfall/contracts`.** Verified: three contracts DTOs
  import `@landfall/widget-catalog` and nothing goes the other way. So an entity cannot be typed as
  `EntityRef` here. It is re-declared structurally and hand-validated with the same rules, with a
  test asserting the two stay assignable.
- **Every type is renderable from a data-only payload** posted by an edge agent, so no field may be
  something only the server could compute honestly, and no field may let a producer assert
  something the renderer cannot check.
- **Caps live in the validator**, not in the renderer's hope. `WIDGET_LIMITS` gains one entry per
  new collection.
- **Closed vocabularies are for things Landfall owns.** A vocabulary that mirrors a vendor's is
  open, because the vendor's will grow and a closed copy silently flattens the growth into
  `unknown`. `@landfall/contracts`'s entity kinds are the house precedent: named, documented, open.

## 1. `events`

```ts
export type EventOutcome = 'success' | 'failure' | 'denied' | 'unknown';

/** Named kinds, NOT closed: a provider's identity vocabulary is theirs and it grows.
 *  Validated as a lower-case token, like an entity kind. CloudTrail alone has eleven
 *  (`Root`, `IAMUser`, `AssumedRole`, `FederatedUser`, `AWSAccount`, `AWSService`, …),
 *  and a closed five-value set would flatten most of them to `unknown`. */
export const ACTOR_KINDS = ['user', 'role', 'service', 'account', 'federated', 'unknown'] as const;

export interface AuditActor {
  kind: string;      // /^[a-z][a-z0-9_]*$/, ≤ 40; ACTOR_KINDS are the named ones
  id: string;        // 1..512
  label?: string;    // ≤ 200
}

export interface AuditEvent {
  t: string;                     // ISO-8601
  actor: AuditActor;
  action: string;                // "PutBucketPolicy", "workflow_run"
  target?: WidgetEntityRef;
  outcome?: EventOutcome;        // default 'unknown'
  sourceIp?: string;             // rendered as text, never resolved or linked
  userAgent?: string;
  errorCode?: string;
  detail?: string;
}

export interface EventsData {
  events: AuditEvent[];          // ≤ MAX_AUDIT_EVENTS (500), newest first
  truncated?: boolean;
  window?: { from: string; to: string };
}
```

Decisions, three of them changed by the review:

- **`actor` is required and structured.** The whole reason this is not `logView` is that the actor
  is a value, not prose.
- **`actor.kind` is open** (changed). The first draft closed it to five values invented here. That
  repeats, in a second place, the exact mistake that removed `findings` from this feature: designing
  a vendor-shaped vocabulary from no capture. It is now named-but-open, matching how
  `@landfall/contracts` treats entity kinds.
- **`firstSeenActors` is gone** (changed). The first draft had the producer assert which actors were
  new, three lines after correctly ruling that a producer must not assert novelty the renderer
  cannot check. The card instead **derives** what it can actually see: an actor appearing exactly
  once in this payload is marked as appearing once in this window, worded as that and not as a claim
  about the actor's history. The derivation is a pure exported function.
- **`sourceIp` is text.** No geolocation, no reverse lookup, no link.
- **`outcome` is closed**, because those four are Landfall's own summary of every provider's
  success-or-not, not a copy of anyone's field.
- Grouping by actor is a pure function over the events array, not a re-query.

## 2. `graph`

```ts
/** How much the architecture map believes this. Mirrors `MemoryConfidence` plus the
 *  human-corrected flag, because a war-room card must not draw an inferred dependency
 *  and a confirmed one identically. */
export type GraphTrust = 'confirmed' | 'established' | 'inferred';

export interface GraphNode {
  id: string;                    // unique within the payload
  label: string;
  /** Only for a node with NO entity. When `entity` is present the badge comes from
   *  `entity.kind`, so one node can never draw two different badges. */
  kind?: string;
  tone?: Tone;
  entity?: WidgetEntityRef;
  trust?: GraphTrust;
  detail?: string;
}

export interface GraphEdge {
  from: string;                  // must name a node in `nodes`
  to: string;                    // must name a node in `nodes`
  label?: string;
  kind?: string;                 // "depends_on", "routes_to"
  tone?: Tone;
  trust?: GraphTrust;
  direction?: 'forward' | 'both' | 'none';   // default 'forward'
}

export interface GraphData {
  nodes: GraphNode[];            // ≤ MAX_GRAPH_NODES (120)
  edges: GraphEdge[];            // ≤ MAX_GRAPH_EDGES (400)
  focus?: string;                // node id the layout centres on
  /** How many nodes the builder left out of this payload, and where to see them all. */
  omitted?: number;
  legend?: string;
}
```

Decisions:

- **Dangling edges are a validation error**, not a render-time shrug. A renderer that invents an
  endpoint draws a claim the data did not make.
- **`trust` is new, and it is the review's most important contract finding.** The architecture map
  is LLM-extracted from uploaded documents; its elements and relationships carry a confidence and a
  human-corrected flag, and its store read filters only on `status: 'active'`. Without this field a
  dependency inferred from a PDF is drawn during an incident exactly like one a person confirmed.
  The renderer distinguishes them and the card says what the distinction means. This is the same
  discipline the world map already applies when it draws "was affected" differently from "is
  affected".
- **`kind` is only for an entity-less node** (changed). The first draft had both `kind` and
  `entity`, whose own kind is what the chip renders, so a payload could draw two different badges
  for one node.
- **No `layout` field and no coordinates.** A producer choosing a layout is a producer choosing how
  convincing its picture looks; a producer supplying positions can put two unrelated things next to
  each other. The renderer decides from the data.
- **`focus` is a single top-level field** (changed). The first draft also allowed a per-node flag
  and then had to rule on the conflict. One way to say it.
- **The caps are lower than the review's proposal** (changed). 300 nodes was the review's number.
  Sixty nodes in a card whose flex basis is 340 to 460 pixels is already a hairball, so the contract
  cap is 120, the render cap is 24, and the card links to the full architecture map for the rest.
  `omitted` carries the count so the card states it rather than silently truncating.

### Layout (renderer, not contract)

A pure function `layoutGraph(nodes, edges, focus, width, height)`, dependency-free, synchronous,
with no randomness, tested as arithmetic independently of React.

1. **Rank.** Breadth-first from the focus, signed: a node reached by following an edge backwards
   ranks negative (upstream), forwards positive (downstream). **Cycle rule, stated because
   `depends_on` is not guaranteed acyclic**: first reached wins, and the traversal visits nodes in
   node-id order at every level, so the result never depends on input array order. With no focus,
   rank by in-degree then by node id.
2. **Order within a rank.** Two barycentre passes, up then down, ties broken by node id. A fixed
   pass count, not convergence, so it always terminates.
3. **Place.** Ranks become columns across the width, positions within a rank spread down the height.
4. **Cap.** At most `GRAPH_RENDER_NODES` (24) are drawn, chosen by rank distance from the focus then
   by degree then by id, and the card states how many are not shown.

Width comes from `useMeasure` with a fallback, the pattern the world map uses. **This is DOM
measurement, and the spec says so**: the guarantee is that the layout is a pure function of an
explicit width parameter, not that nothing measures. An unmeasured card draws a correct picture at
the fallback width rather than an empty one.

### The overflow note is a new convention, not a borrowed one

The first draft claimed the world map already says "N more places not shown". It does not. What
exists: `MAX_GEO_SERIES` is a **planner** fold, so a data-only geo payload of 500 points renders all
500; `chart` reports `{folded}` from a planner-set field; `logView` silently slices to 200 and
`timeline` to 50, saying nothing. A renderer-side cap that states its own overflow is new. It is
introduced here deliberately, with `omitted` as a contract field so the count is data rather than a
renderer guess, and it is worth applying to the older types later.

## 3. `WidgetEntityRef`, the re-declared shape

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

Relations are deliberately not carried: a widget payload names things, and the relation chain
belongs to the incident record, which the resource page already reads.

## 4. The platform-built request

Not a widget payload, but a contract this feature adds. A widget type declares `built: 'platform'`
in its catalog options. For such a type the agent's `add_widget` names a subject instead of a query:

```ts
request: { subject: { entityKey: string } }   // parsed with @landfall/contracts' parseEntityKey
```

`mapWidgetRequest` takes a second branch for these: it requires the subject, refuses an unparseable
key with a reason, skips every query and scope check (which do not apply), and returns a mapping
carrying the subject and no query. Everything downstream, the event pair, the Info view, the
resource page, is unchanged. Research R5a records why this is necessary and why `codeFinding` was
not a usable precedent.

## 5. What does not change

- No timeline event type is added; these are payloads inside events that already exist.
- No change to `agent.widget.*` shapes, to the mutation guard, or to the render provenance.
- No existing type's contract changes. `WIDGET_TYPES` grows by two at the end, so the registration
  order check and the generated snapshot regenerate rather than conflict.
