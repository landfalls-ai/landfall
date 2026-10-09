# Data Model: Landfall Edge Desktop Parity

**Feature**: `specs/20260914-090029-edge-desktop-parity` | **Date**: 2026-09-14

Nothing here is a new server-side table. Every entity below is either (a) held by the daemon and
exposed to the panel through a verb, (b) per-machine viewer state outside the mirror (the rule
`App.tsx:106-114` records), or (c) a shape the web already defines in `libs/warroom-ui`. Where an
entity exists today, its file is named and only the additions are listed.

## 1. Session (daemon-held, never in the panel)

Two independent sessions already exist and stay independent (`apps/edge/src/daemon/main.ts:318-326`):

| Field | Holder | Exposed as |
|---|---|---|
| `orgAccessToken`, refresh token (Keychain) | daemon | `org.session` → `OrgSessionSummary { signedIn, email, orgName, orgSlug, expiresAt, expiresSoon }` — unchanged |
| incident session (`aud: landfall-edge`) per followed room | daemon | never; `status.room` carries `{ slug, incidentId }` only |

Addition: `api.request` selects which of the two signs a proxied call by path (`contracts/transport-seam.md` §3). No new field crosses the bridge.

## 2. Organization (shape from the web, unchanged)

`OrgListItem { slug, name, role }` (`apps/edge/src/panel/ui/daemon.ts:236-240`) plus, for the
extracted org pages, whatever `libs/warroom-ui/src/api/me.ts` returns for `/me/organizations`.
`role` gates Settings (`ADMIN_ROLES`, `isAdminRole` in that file).

## 3. Incident / War room (shape from the lib, unchanged)

`IncidentEvent`, `IncidentMeta`, presence, vetting, admission, governance, paging, on-call and
voice types are those in `libs/warroom-ui/src/api/*.ts`. The mirror's tables
(`apps/edge/src/daemon/mirror/store.ts:207-267`) are unchanged.

Addition for the incident page's offline behaviour: the proxy envelope carries
`servedFrom: 'network' | 'mirror'` and `freshnessMs` so `StaleBadge` can show the age.

## 4. NavigationState (per-machine viewer state, panel-only)

Replaces today's `page: NavPage` + `showOrgSwitcher` in `App.tsx`:

```ts
type Destination =
  | { page: 'home' }
  | { page: 'incidents' }
  | { page: 'integrations'; section?: 'catalog' | 'marketplace' | 'vendor-status' }
  | { page: 'grandbo' }
  | { page: 'architecture' }
  | { page: 'settings'; section?: OrgSettingsSection }   // admins only
  | { page: 'me'; tab?: 'profile' | 'assistants' | 'api-keys' }
  | { page: 'attach' }
  | { page: 'incident'; incidentId: string; tab: 'canvas' | 'context' | 'postmortem' | 'comms' | 'status'; sub?: string };
```

Rules: the incident destination may coexist with a followed room the daemon keeps after the
page is left; `⌘1–⌘7` map to the first seven in rail order; the rail's active item is derived, never
stored twice. Persisted per machine: last destination, rail collapsed state (mirrors the web's
`landfall.railExpanded`).

## 5. Harness and AttachHost (shapes exist; presentation changes)

`AttachModeView`, `AttachHostView` (`apps/edge/src/panel/ui/attach-modes.ts`) are unchanged. The
tile grid derives from them: `{ id, displayName, icon?: dataUrl, installed, attachedTier?,
reason? }`. Selection state (which sheet is open) is viewer state.

## 6. Attention (new read verb, daemon-folded)

```ts
interface Attention {
  votesWaiting: Array<{ incidentId: string; slug: string; proposalId: string; statement: string }>;
  urgentDeliveries: number;           // undelivered tiered deliveries for this participant
  asOfSeq: number; freshnessMs: number;
}
```

Folded from the mirror with the same `projectProposals`/`requiredForMajority` fold the panel uses
(`App.tsx:212-220`), so the badge and the page can never disagree.

## 7. Component (new, for self-install)

```ts
interface ComponentStatus {
  id: 'control-plane-config' | 'adapter:claude-code' | 'adapter:codex' | 'landfall-cli' | 'updater' | 'buzz-desktop';
  kind: 'bundled' | 'installable' | 'third-party';
  state: 'present' | 'absent' | 'installing' | 'failed';
  version?: string; path?: string; reason?: string; obtainFrom?: string;   // third-party: where to get it
}
```

Reported by a new read verb `components`; `landfall-cli` moves `absent → installing → present`
through the write verb `installComponent { id }` (spooled like other writes? No — it is local, not
outbound; it is an accepted-then-progress write, acknowledged with `{ outcome: 'accepted' }` and
observed through `components`). Only `landfall-cli` is installable in this feature.

## 8. EdgeConfig (new, bundled file)

```json
{ "apiBase": "https://api.landfalls.ai", "webBase": "https://app.landfalls.ai", "updateFeed": "https://edge-dl.landfalls.ai" }
```

Resolution order in the daemon: constructor options → environment → this file. Reported in
`status.config = { apiBase, webBase, source: 'options' | 'env' | 'bundled' }` so Settings can show
where the app is pointed (a fleet override becomes visible, not silent).

## 9. Buzz import snapshot (new, file written by Edge; never Buzz's own file)

See `contracts/buzz-one-action.md` for the field list. State on Edge's side is the existing
`attach_hosts` row (`store.ts`, plaintext addressing: `agent_pubkey`, `channel_id`,
`display_name`, `verified_at`) — unchanged.

## State transitions

- **Sign-in**: `signedOut → browserOpened → signedIn(orgChosen | orgPending) → signedOut`
  (`orgPending` only when the account has several organizations; leaves via `org.switch`).
- **Incident page**: `closed → open(tab) ⇄ open(otherTab) → closed`; the daemon's room follow is
  independent: `following` persists across `closed` until `leave`.
- **Component**: `absent → installing → present | failed(reason)`; `present` is re-verified on
  each `components` read (path exists, version readable).
- **Buzz attach**: `not-attached → snapshotWritten → pending(poll) → verified | not-attached`
  (timeout keeps `pending` with the one-sentence instruction visible; never silently reverts).
