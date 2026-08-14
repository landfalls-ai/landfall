# Data Model: War Room Investigation UX

No new backend entity, no migration. This feature is entirely a presentation
change over data already fetched into the browser.

## Modified: `SafeRenderMode` (`libs/artifacts/src/types.ts`)

```ts
export type SafeRenderMode = 'sandboxed-iframe' | 'inline' | 'text' | 'markdown' | 'download';
```

One new variant. `classifySafeRenderMode()` (`libs/artifacts/src/policy.ts`)
maps `text/markdown` to `'markdown'` instead of falling into the generic
`'text'` bucket. All other mappings unchanged.

## New (frontend-only): derived "other investigators" view

Not a stored type — computed at render time in `CanvasPanel.tsx` from the
existing `events: IncidentEvent[]` array already in memory:

```ts
interface OtherInvestigatorGroup {
  humanActorId: string;
  displayName?: string;
  kind?: 'member' | 'guest' | 'agent';
  edgeAgentLabel?: string;
  trail: IncidentEvent[]; // same edge.* event family sub.trail already uses
}
```

Grouped from `events.filter(e => e.type.startsWith('edge.') &&
humanActorId(e) !== subTab)`, keyed by `humanActorId`. Reuses the exact
attribution fields (`displayName`/`kind`/`edgeAgentLabel`) already resolved
elsewhere for presence chips and `sub.trail` entries — no new identity
resolution logic.

## New (frontend-only): artifact count on the sub-investigation header

Not a new type — `sub.artifacts.length`, a field already present on the
existing `SubInvestigation` interface (`CanvasPanel.tsx`), simply read one
level higher in the component tree (the header) in addition to where it's
read today (the `ArtifactList`/`ArtifactCard` section).

## Modified: `CrewFilter` chip key

Chips key and render by `p.agentInstanceId` instead of `p.humanActorId`
(both already present on `Presence`, confirmed via `ActorRef`'s shape in
`edge.service.ts`). Clicking a chip still sets `subTab` to that chip's
`p.humanActorId` — the VALUE written to `subTab` is unchanged; only the
list's own per-row identity (key + visual distinctness) changes.
