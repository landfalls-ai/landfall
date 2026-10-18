# Routes and aliases

The web app's router is the query-param parser in `apps/web/src/app/routes.ts`; the org dashboard
reads `tab` and `section` in `libs/org-ui/src/pages/OrgDashboardPage.tsx`. Every old link below must
keep working (spec edge cases) and lands on the new home.

| Old | New home | Phase |
|---|---|---|
| `?status=1&slug&incident` | Comms tab (`?comms=1…`), Sent view | 2 |
| `?org=1&tab=settings` (no section) | Members | 4 |
| `&section=general` | Sign-in and SSO, Guest access row | 4 |
| `&section=beacon`, `&section=instructions` | Agent instructions (`&section=agent`) | 4 |
| `&tab=integrations&section=marketplace` | Integrations catalog (all providers) | 4 |
| `&tab=integrations&section=vendor-status` | Integrations catalog with Vendor Status Watch open | 4 |
| `/?integrations=1…` (existing redirect) | unchanged, lands on the catalog | 4 |
| `&tab=grandbo&view=architecture` | `&tab=architecture` (Graph) | 5 |

New parameters:

| Param | Where | Values |
|---|---|---|
| `filter`, `q` | `&tab=incidents` | `open` (default), `closed`, `all`; free text |
| `section=agent` | settings | the merged Agent instructions section |
| `view=graph\|list\|sources\|business` | `&tab=architecture` | default `graph` |
| `q` | `&tab=grandbo` | search text (already linked by Resources, not read today) |

The room tab strip (`libs/warroom-ui/src/shared/IncidentSubTabs.tsx`) renders Canvas, Context,
Postmortem and Comms. For one release `'status'` stays a member of `IncidentTab` and of the
`WarRoomRoutes` host contract (`libs/warroom-ui/src/navigation.ts:27`) as an alias whose href is the
Comms href, so the Edge panel and both Jest setups keep compiling; `StatusPage` stays exported as a
thin component rendering Comms' Sent view. Edge's Status branch lives in
`apps/edge/src/panel/ui/App.tsx:525` and its tab set in `apps/edge/src/panel/ui/navigation.ts:62`;
both route `status` to Comms. Web: `apps/web/src/app/routes.ts:41, 98`, `App.tsx:167-175`,
`shell/railSection.ts:31`, `libs/org-ui/src/features/contact/useContactPrompt.ts:62`.

`&tab=architecture&view=` reverses the in-state choice recorded at `ArchitectureMapPage.tsx:12-13,
680-683`, because the merged page has four views and old second-brain links must land on one.
