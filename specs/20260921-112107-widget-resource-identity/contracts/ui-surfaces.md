# Contract: UI surfaces

## Entity chip (`libs/warroom-ui/src/ds/EntityChip.tsx`)

`<a class="ds-entity" href=… data-entity-key=…><span class="ds-entity-kind">distribution</span><span
class="ds-entity-id">E123ABC</span></a>`; kind labels from a small map (`cloudfront_distribution` →
"distribution", `alb_target_group` → "target group", `log_group` → "log group", else the kind with
underscores as spaces). Props: `entity`, `href?` (no href → a `<span>`), `onHoverChange?(key | null)`.

## Info view

Resource section: the chip when `widget.entity` is set (href from `warRoomHost().href.resources?.(slug,
key)` when the host provides it), else the line "No single entity for this read" under the resource
string. Hovering the chip calls `onEntityHover(key)`; leaving calls `onEntityHover(null)`.

## Card

`data-entity="<key>"` when known; class `wg-card--dimmed` when the panel's highlight is set and the
card's key differs or is absent. CSS: `.wg-card--dimmed { opacity: .45; transition: opacity 120ms }`,
none under reduced motion.

## Org page

Tab `resources` (title "Resources"), rendered by `ResourcePage` with the `resource` query; header
shows the chip; sections: "In the architecture map" (or omitted), "Triggered these incidents",
"Read by widgets in", each incident row linking to the war room and each widget row to
`href.warroom(slug, incident) + &widget=<id>`; footer "and N more" when totals exceed the lists;
a "Search memory" link to the Grandbo tab with the entity id as the query.

The incident list's alert entity (`OrgDashboardPage.tsx:265`) becomes a chip linking to the page.

## Host

`OrgRoutes.resources(slug, key)`; `WarRoomRoutes.resources?(slug, key)` (optional: the war room host
may not have org pages).
