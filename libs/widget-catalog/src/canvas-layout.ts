// canvas-layout.ts — feature 20260921-190000 (shared canvas wall). The two
// numeric bounds a resized card has always obeyed, plus one new bound the
// shared arrangement needs, all living here rather than in either of their
// consumers.
//
// `libs/warroom-ui/src/warroom/state/canvasLayout.ts` used to declare
// `CARD_MIN_HEIGHT`/`CARD_MAX_HEIGHT` itself. The new server-side payload
// schema (`libs/contracts`) needs the SAME two numbers to bound a shared
// card's height, and `libs/contracts` cannot depend on `libs/warroom-ui` (the
// dependency runs the other way — warroom-ui is UI, contracts is the shared
// low-level lib). `libs/widget-catalog` is the correct common home: both
// `libs/contracts` and `libs/warroom-ui` already declare it as a manifest
// dependency (checked directly, not the seven-import-sites-but-no-manifest-
// entry mistake the first draft of this feature made for `libs/contracts`),
// and this module is "browser-safe, dependency-free" by the same discipline
// the rest of this package already keeps.
export const CARD_MIN_HEIGHT = 160;
export const CARD_MAX_HEIGHT = 1200;

/**
 * How many items (widgets AND artifacts — a wall's `order` names both) a
 * shared arrangement may carry.
 *
 * Deliberately NOT `MAX_BATCH_WIDGETS` (40, `libs/contracts/src/dto/
 * dashboards.ts`) — that constant bounds a REQUEST array the caller controls
 * (the batched-refresh call), not how many items a wall can hold. The wall
 * already anticipates more: `MAX_LIVE_WIDGETS` (`libs/warroom-ui`) caps only
 * the query-backed subset that gets refreshed live, precisely because pinned,
 * historical and artifact items push a real wall's item count past that.
 * Reusing the wrong constant would have made Share silently fail — a 400,
 * swallowed by the append hook's fire-and-forget error handling — on any room
 * with more than forty items, with the button appearing to have worked.
 */
export const MAX_SHARED_LAYOUT_ITEMS = 150;
