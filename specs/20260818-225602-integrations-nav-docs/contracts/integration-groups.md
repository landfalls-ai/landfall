# Contract: `groupIntegrations`

No network API changes in this feature (see plan.md's Constitution Check). The one interface
worth contracting is the new pure client-side function, since `IntegrationsPanel.tsx` and its test
both depend on its exact shape.

```ts
// apps/web/src/features/integrations/integrationGroups.ts

export type IntegrationGroupKey = 'context-source' | 'paging' | 'chat' | 'source-control';

export interface IntegrationGroup {
  key: IntegrationGroupKey;
  label: string;
  providers: Provider[];
}

export function groupIntegrations(providers: Provider[]): IntegrationGroup[];
```

**Contract**:
- Deterministic, pure — same input always produces the same output, no side effects.
- Output order is fixed: `context-source`, `paging`, `chat`, `source-control` (regardless of input
  order), so the rendered UI's group order never depends on API response ordering.
- A group with zero matching providers is omitted from the returned array (not returned empty) —
  `IntegrationsPanel` renders exactly the groups present, no empty-state headings.
- Every provider in the input appears in the output at least once (invariant asserted in
  `integrationGroups.test.ts`); a provider may appear in more than one group if its capabilities
  span more than one group's mapping.
- Never throws — an unrecognized capability value is skipped for grouping purposes, not fatal to
  the whole render (defensive: today's known capability values fully cover all real adapters, but
  the function does not assume `Capability`'s union is exhaustively matched forever).

## Contract: docs page registry additions (`apps/docs/src/nav.ts`)

Not a network contract — a data contract every consumer of `PAGES` (sidebar, `App.tsx` routing,
`head.ts`, `scripts/gen-sitemap.mjs`) already relies on. This feature adds 6 entries and edits the
`section` field of 2 existing entries; it does not change `DocPage`'s shape, so every existing
consumer keeps working unchanged (verified in research.md R1/R6). Each new entry MUST have a
unique `path`, and its `path` MUST match the guide's actual route/file so `App.tsx`'s
`PAGES.find((p) => p.path === route)` resolves it.
