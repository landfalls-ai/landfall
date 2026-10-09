# Read contract: incident classification (`category`)

**Status**: FINAL as implemented (post senior-design-review fixes, 2026-09-10). Every shape below
was verified against the merged code, not just the plan — the differences from the pre-review
draft are called out inline where they matter for a consumer.

**Audience**: this document is the stable contract for anything OTHER than this feature that
needs to read an incident's classification, or needs to know what category a trigger source
suggests — most concretely, epic #640 (classification-aware on-call routing) and epic #641
(Palo Alto Cortex XDR integration), both explicitly deferred to a later batch. Consume this
contract; do not re-derive the shape from this feature's implementation, and do not depend on
anything in `research.md`/`data-model.md` that isn't restated here — those are this feature's own
design rationale, not a promise to future consumers.

This contract is additive-only going forward: a future feature MAY add a new `IncidentCategory`
value or a new `TRIGGER_SOURCE_CATEGORY_MAP` entry without breaking anything documented here. A
breaking change to any shape below (renaming a field, removing an existing category value, or
narrowing `category`'s read-model type to a closed enum) requires a new spec of its own, not a
silent edit to this file.

## 1. The category vocabulary — and the READ-MODEL TYPE IS `string`, not the enum

```ts
// libs/contracts/src/incident-category.ts
export const INCIDENT_CATEGORIES = ['security', 'infra', 'app'] as const;
export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number];
```

**Read this section carefully — it is the one place the pre-review draft of this contract
disagreed with itself (senior design review M5) and the fix matters for how you type your own
code against it.**

- `IncidentCategory` (the closed, three-member union above) is the type of a **known, suggestable**
  value — it is what `TRIGGER_SOURCE_CATEGORY_MAP`'s values are, and what `suggestCategoryForSource`
  returns (or `null`).
- The **read-model field itself** — `IncidentState.category`, `IncidentView.category`, and the
  `state.category` you get back from every endpoint in §2 — is typed **`string | null`**, NOT
  `IncidentCategory | null`. This is deliberate, not an oversight: it is the exact same open shape
  this codebase already uses for `status`/`severity`/`alertSource`/`stage` on the same `Incident`
  read model, and the projection's fold (`apps/core-api/src/incidents/incident-events.ts`) does not
  validate `category` against the closed vocabulary — an unrecognized string (from a future
  release's wider vocabulary, or from a member session appending a value outside
  `INCIDENT_CATEGORIES` today — see §4) folds straight through rather than being rejected.
- **Practical rule for a consumer**: treat `category` as an open string for storage/typing
  purposes, but use `INCIDENT_CATEGORIES`/`IncidentCategory` to recognize the values you know how
  to act on, with an explicit fallback/default arm for anything else — the same discipline this
  codebase already applies to `LifecycleStage`/`status`/`severity`. A consumer that types
  `state.category` as `IncidentCategory | null` and switches on it exhaustively will compile today
  and then silently mishandle (or throw on) a value this feature's own map already reserves for a
  later epic (see §3) or one a member session set by hand.
- There is no runtime "unclassified" member of this vocabulary. Unclassified is represented as the
  **absence** of a value (`null`), never as a string like `"unclassified"`. Always check for
  `null` explicitly rather than treating every non-enum string as an error case.

## 2. Reading an incident's current classification

Every general-purpose incident read already carries these two fields — no new endpoint exists or
is needed for this. Both fields are **always present** (never `undefined`) on every response shape
below, including the incident-creation response (see the note in §2.1).

### 2.1 Single-incident detail — `GET /orgs/:slug/incidents/:id/state`

The response's `state` object (already a loosely-typed record per
`IncidentStateSchema`/`libs/contracts/src/dto/incidents.ts`) carries, alongside the existing
`status`/`severity`/`title`/etc.:

| Field | Type | Meaning |
|---|---|---|
| `category` | `string \| null` | Current classification. `null` = unclassified — no signal existed to suggest one, and no human has set one. |
| `categoryConfirmed` | `boolean` | `false` = `category` (if non-null) is only an unreviewed auto-suggestion, never treat it as decided. `true` = a human explicitly confirmed or set this value. **Guaranteed `false` when `category` is `null`** — enforced by the fold itself (`applyEvent`'s `category.changed` case refuses to set `categoryConfirmed: true` on a payload that does not carry a real, non-empty string `category`), not merely by an untested convention. This is what makes the invariant safe to rely on even though the append boundary does not payload-validate this event type (see §4). |

A consumer that treats `category` as authoritative without checking `categoryConfirmed` is doing
it wrong — e.g. #640's routing MUST decide for itself (as a separate, later spec) whether an
unconfirmed suggestion is enough to route on, or whether it requires `categoryConfirmed: true`
first. This feature does not make that call; it only guarantees the flag is always accurate and
available to make it with.

**These two fields also appear on `POST /orgs/:slug/incidents` (incident creation).** Unlike the
tile-only fields (`selfMonitoring`/`alertSource`/`alertContext`/`alertEntity`, which are absent
from the create response), `category`/`categoryConfirmed` ride the same denormalized-column path
as `title`/`status`/`severity` and are present everywhere those are — a freshly-created incident
simply reads `category: null, categoryConfirmed: false`, the same way `title: null` does today.

### 2.2 Incident list — `GET /orgs/:slug/incidents`

Each item in `items[]` carries the same two fields (`category`, `categoryConfirmed`), sourced
identically (the denormalized `Incident.category`/`Incident.categoryConfirmed` columns — not a
separate marker-event fold like `selfMonitoring`/`alertSource`).

### 2.3 Timeline (full history, for audit/explainability)

`GET /orgs/:slug/incidents/:id/events` returns every event including:
- `category.suggested` — `{ category: string, source: TriggerSource }`, `actorType: 'system'`. In
  practice `category` is always a real `IncidentCategory` member here, because the only code path
  that appends this event (`TriggersService.ingest()`) only does so when
  `suggestCategoryForSource` returned a non-null value — but the payload schema
  (`CategorySuggestedPayloadSchema`) types it as `z.string()`, not the closed enum, for the same
  forward-compatibility reason as §1.
- `category.changed` — `{ category: string, previousCategory: string | null }`, `actorType:
  'human'`, with the standard `TimelineEvent` envelope's `actorId`/`occurredAt` giving who and when.

A consumer needing "why is this classified this way" (e.g. a routing decision's own audit trail)
should cite the relevant timeline event's `id`/`seq`, not just the projected `category` value.

## 3. The source → category mapping (for suggesting, not just reading)

```ts
// libs/contracts/src/incident-category.ts
export const TRIGGER_SOURCE_CATEGORY_MAP: Partial<Record<TriggerSource, IncidentCategory>>;
export function suggestCategoryForSource(source: TriggerSource | string): IncidentCategory | null;
```

- Exported from the `@landfall/contracts` package root — import `suggestCategoryForSource` or the
  map directly; do not hardcode a parallel copy of the source→category associations anywhere else
  (FR-014). This is the same mapping `TriggersService.ingest()` uses to seed `category.suggested`
  — reading it gives you exactly what a new incident from that source would be suggested as.
- **`@landfall/contracts` is a server-side package.** If your consumer is a browser bundle (e.g. an
  `apps/web` page), you cannot import this module directly — there is no Vite alias for
  `@landfall/contracts`, and importing it would fail at build/run time despite typechecking
  cleanly (see `libs/warroom-ui/src/warroom/isDirectedAddress.ts` for the established precedent
  and why this codebase's convention is a small local duplicate/label-map instead, e.g.
  `libs/warroom-ui/src/lib/incidentCategoryLabel.ts`). This contract's guarantee is about the
  backend's mapping being centralized in ONE file, not about every runtime being able to import it.
- **This feature's own mapping table is deliberately incomplete for security sources** — as of
  this feature, zero registered `TriggerSource` values map to `'security'`, because no
  security-signal vendor integration has shipped. Three sibling epics are each expected to add both
  a new `TriggerSource` literal (in `trigger-sources.ts`) AND a corresponding
  `TRIGGER_SOURCE_CATEGORY_MAP` entry (typically `'security'`) as part of their own scope — this
  feature does not do that for them, and a consumer must not assume today's map already covers a
  source that doesn't exist yet:
  - epic #627 (AWS-native cloud security signals — GuardDuty, Security Hub, WAF)
  - epic #630 (EDR/XDR read integration — CrowdStrike Falcon)
  - epic #641 (Palo Alto Cortex XDR integration)
- A consumer MUST treat a missing map entry as "no reliable signal," never coerce it to a default
  category.

## 4. Authorization surface for changing classification

- `category.changed` is a member of `HUMAN_ONLY_EVENT_TYPES` (`libs/contracts/src/dto/
  incidents.ts`) — appending it requires the same authenticated, human member-session standing as
  every other human-only incident action (`status.changed`, `stage.changed`, etc.). No
  finer-grained role/permission check exists or is planned by this feature.
- A future feature that wants a stricter gate (e.g. "only a security-team member may reclassify a
  `security` incident") is a new authorization decision outside this contract's scope — nothing
  here promises today's gate stays exactly this permissive forever, but nothing here changes it
  either.
- **Known gap, recorded rather than silently assumed away (senior design review M4)**: the generic
  append boundary (`POST .../:id/events`, `AppendEventSchema`) validates only the envelope
  (`type`/`expectedSeq`/`payload: unknown`) — it does NOT validate `category.changed`'s payload
  against `CategoryChangedPayloadSchema` or `INCIDENT_CATEGORIES`. This is not unique to this
  feature (no existing human-only event type is payload-validated at this boundary either —
  `status.changed`'s `status` string isn't checked against a status enum). The practical
  consequence: any authenticated member session CAN append `{category: "anything"}` (including a
  value outside `INCIDENT_CATEGORIES`) and it will fold into the read model as a confirmed
  classification, because a human decision is authoritative by design. What this feature DOES
  guarantee, and enforces in the fold itself rather than at the boundary: an EMPTY, missing, or
  non-string `category` value can never flip `categoryConfirmed` to `true` (§2.1's invariant) — a
  malformed payload is a no-op, not a silently-broken confirmed-null state. A consumer that needs
  categories to stay within `INCIDENT_CATEGORIES` for its own purposes must validate that itself;
  this contract does not promise the stored value is always a recognized member.

## 5. What this feature explicitly does NOT provide (so a consumer doesn't assume it)

- No retroactive classification of incidents that existed before this feature shipped (FR-012) —
  such incidents simply have `category: null, categoryConfirmed: false` until a human classifies
  them or a new triggering event supplies one.
- No routing behavior of any kind (epic #640's scope, not this one's).
- No new vendor/trigger-source integration (epic #641's scope, not this one's, nor #627's/#630's)
  — the mapping table is ready to receive new entries, but this feature adds none for security
  sources itself.
- No bulk/batch reclassification API — one incident, one `category.changed` event, one action.
- **No way to revert a classified incident back to unclassified.** `CategoryChangedPayloadSchema`'s
  `category` field is non-nullable — a human can confirm a suggestion, override it to a different
  named category, or classify a previously-unclassified incident, but there is no action that sets
  `category` back to `null` once it has a value. This is a deliberate scope call (spec.md
  Assumptions), not an oversight: the epic's acceptance criteria describe confirm/override, never
  "undo". A consumer that needs revert-to-unclassified semantics (unlikely for #640/#641, both of
  which act on a positive classification) would need a new event type, not a variant of this one.
- **No exposure through the war-room agent brief / MCP `get_brief` surface.** The Edge/MCP agent
  brief (`FrameIncidentSummary`, `libs/context-frame/src/types.ts`; assembled in
  `room-state.port.ts`'s `readFrame`) carries a hand-picked field list —
  `title`/`severity`/`status`/`alertSource`/`alertEntity` — and this feature does not add `category`
  to it. This is a deliberate scope boundary, not an omission the way the war-room UI's data source
  (`useIncidentMeta`) originally was (that one was a real bug, fixed in this same feature — see
  data-model.md §6.2's history note): the in-process Beacon/diagnosis-agent's own `AgentContext`
  never carried `severity` either, so category joining that same "not every field reaches the
  agent brief" precedent is consistent, not novel. Epic #641 (Cortex XDR) is the natural future
  consumer of a `security` classification reaching an agent — if and when a later feature wants
  category in the brief, that is a new, small addition to `FrameIncidentSummary`/`readFrame`, not a
  gap this contract promises is already closed.
