# Contracts: Minimal UI Reorganization — Web Component & State

Web-side contracts for the reorganized chrome. These are the stable shapes the implementation must honor so tests can assert against them.

## 1. Right-edge side menu state (extends `useWarroomStore`)

`apps/web/src/features/warroom/state/warroomStore.ts` — new fields + actions, mirroring the chat's `roomCollapsed`/`chatWidth`/`toggleRoom`/`setChatWidth`.

```ts
interface WarroomState {
  // …existing chat fields…
  menuCollapsed: boolean;          // default true  (closed on first visit — FR-010/SC-004)
  menuWidth: number | null;        // px when open; null = default; clamped like chatWidth
  toggleMenu(): void;              // flips menuCollapsed; persists via saveMenuLayout
  setMenuWidth(width: number): void; // clamps + persists
}
```

Persistence: `apps/web/src/features/warroom/state/menuLayout.ts` (mirrors `chatLayout.ts`).
```ts
const MENU_LAYOUT_KEY = 'landfall.warroom.menuLayout';
interface MenuLayout { width: number | null; collapsed: boolean } // default { width: null, collapsed: true }
function loadMenuLayout(): MenuLayout;   // seeds store initial state
function saveMenuLayout(l: MenuLayout): void;
// clamp reuses the chat's clampChatWidth-style pure clamp
```

## 2. `<SideMenu>` component

`apps/web/src/features/warroom/SideMenu.tsx`
- Renders a **thin edge rail** at the extreme right when `menuCollapsed` (mirroring the chat's 56px collapsed rail); activating it calls `toggleMenu()` to open.
- When open, renders the former top-bar surface: navigation to **Status page / Postmortem / Comms / Integrations** (the existing `href.*` builders) and the **Share-with-agent / Voice / Start-investigation** actions (the existing handlers/props relocated from `WarRoomHeader`).
- Coexists with the right-docked chat — no overlap when both open (FR-011/SC-006); on wide viewports it pushes layout, on narrow it overlays as a drawer (research D3).
- Keyboard-operable; exposes expanded/collapsed state (`aria-expanded`) and manages focus on open/close (FR-022/SC-011).

**Test contract** (`SideMenu.test.tsx`): defaults closed (only the rail visible) with no prior preference; opening reveals all former top-bar actions; closing returns to the rail; relocated state-changing actions retain their existing confirm/approve behavior (guardrail preserved — FR-012).

## 3. `<WarRoomHeader>` (clean top bar)

`apps/web/src/features/warroom/WarRoomHeader.tsx`
- Informational content = **only the incident display id** (`{orgName} {number}`); the raw-UUID renders (current lines 34 & 46, `incident.slice(0,8)`) are **removed** (FR-001/SC-001/SC-010).
- No longer hosts the nav LinkButtons or the Share/Voice/Start actions (moved to `<SideMenu>` — FR-008/SC-005).
- May host only minimal chrome affordances: the incident id, the user icon (§4), and the side-menu edge affordance; long org names truncate with full value on `title` (edge case).

**Test contract** (`WarRoomHeader.test.tsx`): renders the display id text; asserts **no** raw UUID substring appears; asserts the relocated action buttons are absent from the header.

## 4. `<UserIcon>` + profile settings

`apps/web/src/ds/UserIcon.tsx` — a small circular initials mark for the **current** user (initials via `format.ts:initials`); fallback to email-local-part-derived initials when `displayName` is null (FR-017); hidden/disabled if the current user cannot be resolved (FR-018). Never renders a raw id (FR-013/FR-021).

`apps/web/src/app/useCurrentUser.ts` — new hook/context fed by `GET /me` (via `api/me.ts` `getMe()`); exposes `{ displayName, email, initials, loading }`.

`apps/web/src/features/settings/ProfileSettings.tsx` — settings surface (modal or `settings` route, research D4) copying the `GuestJoinConfig.tsx` card pattern: view email (read-only) + edit display name; save via `api/me.ts` `updateProfile()`; on success the `useCurrentUser` value and the `<UserIcon>` update; invalid input surfaces an error and keeps the prior value (FR-016/SC-008).

`apps/web/src/api/me.ts`
```ts
function getMe(): Promise<MeProfile>;                          // GET /me
function updateProfile(input: UpdateProfile): Promise<MeProfile>; // PATCH /me
```

## 5. `<BackButton>` (consistent top-right)

`apps/web/src/ds/BackButton.tsx` — one shared control, always positioned **top-right**, with a consistent label/shape.
```ts
interface BackButtonProps { onBack?: () => void; href?: string; label?: string } // one of onBack|href
```
- Used by `DocShell.tsx` (replacing the left `.doc-back` `← Back to War Room` — it now renders top-right) and by `CanvasPanel.tsx` for the sub-investigation exit (`onExitSub`), standardized to top-right.
- "Back" uses the existing navigation model (an `href.*` full-page nav, or the `onExitSub` handler) — no routing library introduced.

**Test contract** (`BackButton.test.tsx` + per-sub-page checks): the control is positioned top-right on 100% of sub-pages (Postmortem, Comms, Status, canvas sub-investigation); it is a single shared component; it never appears on the left (FR-019/FR-020/SC-009).

## 6. Incident display id (web)

`apps/web/src/lib/incidentDisplayId.ts` — `formatIncidentDisplayId(orgName, number)` mirroring the server formatter (or the client consumes the server-provided `displayId`). Consumed by `WarRoomHeader`, `LiveIncident.tsx` (replacing the full-UUID render at line 123), and any other surface that previously showed an incident id.
