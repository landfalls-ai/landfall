// product-shot.ts: the one real screenshot of the product on this page
// (landing review D11): a war room from a demo room, with role names only,
// shown in the shared-context section and as the desktop hero visual.
//
// The picture is captured separately and committed as
// `src/assets/product/war-room-ledger.jpg`. Until that file exists the build
// must still pass, so it is found with `import.meta.glob`, which resolves to
// an empty object when nothing matches, instead of a static import, which
// would fail the build. Both Vite builds (client and SSR prerender) run the
// same glob, so they agree on the URL and hydration stays exact.
//
// Capture it at 16:10 (for example 1600x1000), the box the page reserves for
// it below, so the image does not shift the layout when it loads.

const found = import.meta.glob<string>('./assets/product/war-room-ledger.jpg', {
  eager: true,
  import: 'default',
});

/** The screenshot's URL, or `null` while the file is not in the repo. */
export const PRODUCT_SHOT_URL: string | null = Object.values(found)[0] ?? null;

/** The box reserved for the screenshot (its expected pixel size). */
export const PRODUCT_SHOT_SIZE = { width: 1600, height: 1000 } as const;

/** Says exactly what the capture shows (captured 2026-10-06 from origin/dev
 * in a demo room, role names only). */
export const PRODUCT_SHOT_ALT =
  "Screenshot of a Landfall war room during a simulated incident: on the Context ledger, a finding that the origin owner's Claude Code shared, confirmed by the incident commander and now in the shared context, and a hypothesis from the incident commander's Codex still waiting for a teammate. The room's chat runs beside it.";

export const PRODUCT_SHOT_CAPTION =
  "Real product, during a simulated incident in a demo room. A finding one responder's harness shared reached the shared context once a teammate confirmed it. The hypothesis below it is still waiting.";
