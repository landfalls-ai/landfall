# UI contract: Context tab (Ledger)

No HTTP, event or realtime contract changes. The only server-visible change is the wording of one
400 message (`vetting.service.ts`, FR-032). This file fixes the component seams the web and Edge
hosts depend on, so both hosts and the tests agree on them.

## `ContextView` props (exported from `@landfall/warroom-ui`)

```ts
export interface ContextViewProps {
  slug: string;
  incident: string;
  canVote?: boolean;              // unchanged, default true
  viewerHumanActorId?: string;    // unchanged
  now?: string;                   // unchanged test seam
  initialSeen?: SeenMarker | null;// unchanged test seam
  markSeenOnOpen?: boolean;       // unchanged test seam
  /** NEW. Absolute link to this tab opened on one item. Web supplies it;
   * Edge omits it and the "Copy link" control is not rendered (FR-019). */
  itemLink?: (ref: ContextItemRef) => string;
  /** NEW test seam, replaces `initialSpotlight` (legend removed). */
  initialFilter?: 'all' | 'in-context' | 'waiting' | 'removed';
}
```

`initialSpotlight` is removed. Both call sites (`apps/web/src/pages/WarRoomPage.tsx:628`,
`apps/edge/src/panel/ui/pages/IncidentPage.tsx:407`) pass neither, so removal is not breaking for
them.

## Chat hand-off

```ts
// ChatStream, RoomPanel, messageRenderers' render context
onReviewStaged?: (claimSeq: number) => void;   // was () => void
```

Hosts:

```ts
onReviewStaged={(seq) => {
  useWarroomStore.getState().setSelectedGovernanceRef({ kind: 'finding', seq });
  navigate(href.context(slug, incident));          // web
  // onNavigateTab('context')                      // Edge
}}
```

`ContextView` MUST, whenever `selectedGovernanceRef` changes to a ref present in the view: add it to
`open`, reset the filter to `all` if the item is hidden by it, scroll its row into view and move
focus to its row button.

## Web item URL

`href.context(slug, incident) + '&item=' + encodeURIComponent(itemParam(ref))`, where
`itemParam` is `finding-<seq>` or `proposal-<proposalId>`. `WarRoomPage` parses `item` once on mount
and sets `selectedGovernanceRef`. An unknown or malformed value is ignored.

## `useGovernance` additions

```ts
/** Flag with a reason, then (unless the viewer authored it) vote to remove with the
 * same reason. Resolves after both; rejects with the first refusal. */
challenge: (anchorSeq: number, kind: ContextItemKind, reason: string, opts: { selfRetract: boolean }) => void;
```

Existing actions keep their signatures. `flagItem` stays exported (other callers) but the Context
tab no longer renders a bare Flag button.

## Accessibility contract

- The ledger is an ordered list (`ol`, `data-testid="context-timeline"`); each item row's header is
  a `button` with `aria-expanded` and an accessible name of "<state word>: <statement>, proposed by
  <label> at <HH:MM> UTC".
- State shapes are `aria-hidden`; the state word is always in the accessible name.
- The vote trail has an accessible summary (`data-testid="tally"`), for example "Proposed by
  pickjonathan's Codex. For: jhonny. Accepted 10:01."
- Filter chips are `button`s with `aria-pressed`; the sync pill and "+ Propose" are disclosure
  buttons with `aria-expanded`.
