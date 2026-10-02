# Contract: second brain learning (REST, events, model output)

This file is the single source of truth for shapes shared by the backend and the interface. All routes
sit under the existing guards of the memory controllers (`SessionAuthGuard` + `PoliciesGuard`), `member`
unless noted. All ids are UUID strings; all times ISO 8601 strings.

## Shared types

```ts
type Lens = 'architecture' | 'stability' | 'continuity' | 'response';
type Maturity = 'seedling' | 'growing' | 'established' | 'retired';
type Relation = 'confirms' | 'refines' | 'contradicts' | 'replaces';
type LessonOutcome = 'new' | 'corroborated' | 'refined' | 'contested' | 'superseded';
type UseOutcome = 'helped' | 'did_not_apply' | 'wrong';
type ImprovementKind = 'investigate' | 'mitigate' | 'repair' | 'detect' | 'prevent';
type ImprovementStatus = 'open' | 'done' | 'dismissed';
type Priority = 'p1' | 'p2' | 'p3';
interface EvidenceRef { seq: number; quote: string }   // quote is copied by the host from the claim
```

## 1. Memory entries

### `GET /o/:slug/memory/entries` (existing; fields added to each entry)

```ts
{
  kind: 'fact' | 'lesson';            // 'fact' = legacy or hand-added
  lens: Lens | null;
  maturity: Maturity;                 // derived at read time
  corroborations: number;             // distinct supporting incidents
  uses: { total: number; helped: number; wrong: number };
  contested: boolean;                 // an active entry links to it with 'contradicts'
  evidenceCount: number;
  humanCorrected: boolean;
  supersededBy: string | null;
  lastConfirmedAt: string | null;     // newest evidence or corroboration
}
```

### `GET /o/:slug/memory/entries/:entryId` (new)

```ts
{
  entry: MemoryEntryListItem;         // the list shape above
  reasoning: string | null;
  evidence: Array<{
    incidentId: string; incidentDisplayId: string | null; incidentTitle: string | null;
    seq: number; quote: string; at: string;
    stillAdmitted: boolean;           // false when withdrawn, quarantined or demoted later
  }>;
  history: Array<{
    seq: number; type: string;        // memory.entry.created | .revised | .corroborated | .superseded
                                      // | .linked | .evidence_withdrawn | .corrected | .downgraded | .deleted
                                      // | .reinstated (a superseded belief is in force again because the
                                      //   finding that replaced it was withdrawn; review round 2026-10-02)
    actor: string; at: string; summary: string;
    incidentId?: string; incidentDisplayId?: string | null;
    previous?: { title: string; summary: string };
  }>;
  links: Array<{
    direction: 'out' | 'in'; relation: Relation; reason: string;
    entry: { id: string; title: string; maturity: Maturity; status: string };
  }>;
  citations: Array<{
    incidentId: string; incidentDisplayId: string | null; citedAt: string;
    offeredVia: 'query' | 'room-open'; outcome: UseOutcome | null;
  }>;
}
```

404 when the entry does not exist in the tenant.

### `POST /o/:slug/memory/:entryId/retire` (new, admin)

Body `{ reason: string }` (1 to 500 chars). Returns `{ entry: MemoryEntryListItem }`. Appends
`memory.entry.downgraded` with the reason and the actor; the entry stays readable.

## 2. Learning review

### `GET /o/:slug/incidents/:incidentId/learning` (new)

```ts
{
  status: 'none' | 'pending' | 'complete' | 'empty';
  // none: incident never closed. pending: closed, pass not finished.
  // empty: pass ran and stored no review; `reason` says why.
  reason?: 'demo' | 'disabled' | 'before-feature' | 'nothing-admitted';
  // Optional, only beside status 'empty'. demo: a demo or practice room, never
  // learned from. disabled: learning is switched off for the deployment.
  // before-feature: the incident was closed before the learning cycle existed.
  // nothing-admitted: nothing was in the main context at close.
  review?: {
    id: string; incidentId: string; incidentDisplayId: string | null;
    closeSeq: number; generatedBy: 'model' | 'fallback'; createdAt: string;
    narrative: Array<{ text: string; evidence: EvidenceRef[] }>;
    contributingFactors: Array<{ text: string; evidence: EvidenceRef[] }>;
    wentWell: Array<{ text: string; evidence: EvidenceRef[] }>;
    timings: { acknowledgeMs: number | null; diagnoseMs: number | null;
               mitigateMs: number | null; resolveMs: number | null };
    lessons: Array<{
      entryId: string | null; lens: Lens; title: string; statement: string; reasoning: string;
      subject: { type: string; key: string; label: string };
      outcome: LessonOutcome; evidence: EvidenceRef[];
      relatesTo?: { entryId: string; title: string; relation: Relation; reason: string };
    }>;
    architecture: {
      elements: Array<{ elementId: string | null; key: string; type: string; title: string;
                        reasoning: string; isNew: boolean; evidence: EvidenceRef[] }>;
      relationships: Array<{ relationshipId: string | null; fromTitle: string; toTitle: string;
                             reasoning: string; isNew: boolean; evidence: EvidenceRef[] }>;
    };
    recommendations: Array<{ improvementId: string | null; kind: ImprovementKind; title: string;
                             endState: string; priority: Priority }>;
    dropped: number;                  // drafted items dropped for lack of valid evidence
  };
}
```

## 3. Architecture picture

### `GET /o/:slug/architecture-map/picture` (new)

```ts
{
  nodes: Array<{
    id: string; key: string;
    type: 'service' | 'component' | 'data_store' | 'external_dependency';
    title: string; confidence: string; humanCorrected: boolean;
    origins: string[];                // e.g. ['aws'], ['document'], ['incident'], or several
    assumed: boolean;                 // true when every origin is 'incident'
    evidenceCount: number; incidentCount: number; lastObservedAt: string | null;
  }>;
  edges: Array<{
    id: string; from: string; to: string; type: 'depends_on';
    origins: string[]; assumed: boolean;
    evidenceCount: number; incidentCount: number; lastObservedAt: string | null;
  }>;
}
```

Only active elements and relationships. `from` and `to` are node ids.

### `GET /o/:slug/architecture-map/elements/:id/why` and `.../relationships/:id/why` (new)

```ts
{
  target: { kind: 'element' | 'relationship'; id: string; title: string; type: string;
            summary?: string | null; confidence?: string; humanCorrected?: boolean;
            fromTitle?: string; toTitle?: string; assumed: boolean };
  evidence: Array<{ incidentId: string; incidentDisplayId: string | null; incidentTitle: string | null;
                    seq: number; quote: string; reasoning: string; at: string }>;
  sources: Array<{ origin: string; label: string; addedAt: string }>;
  history: Array<{ at: string; type: string; summary: string }>;
}
```

## 4. Improvements

### `GET /o/:slug/improvements?status=open|done|dismissed|all` (new; default `open`)

```ts
{ improvements: Array<{
    id: string; title: string; kind: ImprovementKind; endState: string; priority: Priority;
    status: ImprovementStatus; ownerName: string | null; linkUrl: string | null;
    sourceIncidentId: string; sourceIncidentDisplayId: string | null;
    sourceEntryId: string | null; sourceEntryTitle: string | null;
    createdAt: string; statusChangedAt: string | null; statusChangedBy: string | null;
}> }
```

### `PATCH /o/:slug/improvements/:id` (new, member)

Body, all optional: `{ status?: ImprovementStatus; ownerName?: string | null; priority?: Priority;
linkUrl?: string | null }` (`linkUrl` must be http or https). Returns `{ improvement }`.

## 5. Timeline events

### `memory.learned` (new, server-only: in `SERVER_ONLY_EVENT_TYPES`, never accepted from a client)

```ts
{
  closeSeq: number; reviewId: string; generatedBy: 'model' | 'fallback';
  lessons: Array<{ entryId: string; title: string; lens: Lens; outcome: LessonOutcome }>;  // max 8
  architecture: { elements: number; relationships: number };   // counts of new assumptions
  improvements: number;
}
```

One per close. Rendered in the room as an informational card with no buttons, linking to the second
brain and to the incident's learning review.

### `related.suggested` (existing; one optional field added)

```ts
beliefs?: Array<{ entryId: string; title: string; summary: string;
                  maturity: Maturity; corroborations: number }>;   // max 3
```

### `memory.proposed`, `memory.proposal.decided` (existing)

No longer emitted by the product. Stay readable; the proposal card renders read-only.

## 6. Model output (`synthesizeLearningReview`), before host validation

```
narrative[<=8], contributingFactors[<=6], wentWell[<=5]: { text, evidenceSeqs[] }
lessons[<=8]: { lens, subject: { type, key }, title<=120, statement<=600, reasoning<=400,
                evidenceSeqs[1..6], relatesTo?: { ref, relation, reason } }
architecture: {
  elements[<=12]:      { key, type, externalKind?, title, reasoning, evidenceSeqs[] },
  relationships[<=12]: { from, to, reasoning, evidenceSeqs[] } }
recommendations[<=6]:  { kind, title, endState, priority, lessonIndex?, evidenceSeqs[] }
```

Host validation: drop any seq not shown to the model; a lesson, element or relationship must keep at
least one admitted-claim seq or it is dropped and counted; quotes are copied from claim statements by
the host; a subject outside the cited claims' derived subjects or the known elements is replaced by the
primary claim's subject; an unknown `relatesTo.ref` is stripped; text containing a participant's name
is dropped.

## 7. Maturity rule (derived, never stored)

- **retired**: status downgraded or deleted, or expired.
- **established**: 3 or more supporting incidents, or 2 or more with at least one helpful use; and not
  contested.
- **growing**: 2 or more supporting incidents, or one helpful use, or hand-added.
- **seedling**: otherwise.

## 8. Config

`ORG_LEARNING_ENABLED` (default true), `ORG_LEARNING_USE_MODEL` (default true),
`ORG_LEARNING_MODEL_TIMEOUT_MS` (default 120000), `ORG_LEARNING_MERGE_DISTANCE` (default 0.25: the
largest cosine distance at which the host treats a new lesson as the same as an existing one about
the same subject, when the model named no relation).
