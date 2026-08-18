# Contract: `codeFinding` widget type

## `WidgetTypeSchema` (`libs/contracts/src/dto/agent.ts:10`)

```ts
export const WidgetTypeSchema = z.enum(['chart', 'stat', 'table', 'logView', 'timeline', 'codeFinding']);
```

Additive enum member — every existing switch/exhaustiveness check on `WidgetTypeDto` (e.g. `WidgetCard.tsx`'s `body()`) gains one new case; nothing existing changes shape.

## `CodeFindingWidgetPayloadSchema` (new)

```ts
export const CodeFindingWidgetPayloadSchema = z.object({
  codeRef: CodeRefSchema,           // existing shape, agent.ts:31-42 — reused verbatim
  snippet: z.object({
    lines: z.array(z.string()),
    startLine: z.number().int().positive(),
  }),
  findingSeq: z.number().int(),     // the agent.finding/edge.finding event this widget presents
});
```

## Emission

A `codeFinding` widget is requested/executed the same way every other agent-built widget is (`agent.widget.requested` → `agent.widget.executed`), but skips the query-execution pipeline stages that exist for metric-query widgets (`agent.widget.codegen`/`.validated`/`.signed`) — it goes straight from `requested` to `executed`, the same shortcut the existing static status widget (`STATUS_WIDGET_TYPE`, `apps/core-api/src/diagnosis/status-widget.ts`) already takes for a non-query-driven type. `agent.widget.executed`'s `data` field carries the `CodeFindingWidgetPayloadSchema` shape above instead of a query result.

## Frontend rendering

`WidgetCard.tsx`'s `body()` switch gains:

```ts
case 'codeFinding':
  return <CodeFindingBody data={w.data} />;
```

`CodeFindingBody` (new component, `apps/web/src/widgets/bodies/`) renders the snippet with line numbers (reusing the existing syntax-display primitive already used elsewhere in `apps/web/src/widgets/bodies/`, if one exists — verify in tasks) and a link built the same way `messageRenderers.tsx`'s existing `codeRefLabel()`/permalink handling already works for the chat-message badge, so the widget and the badge render identical link text/target for the same `codeRef`.

No `moduleId` is set on this widget (it is a snapshot, not a live-polled query result), so `WidgetCard.tsx`'s existing status-badge logic (`WidgetCard.tsx:48-59`) already correctly shows "rendered · not live" without any new special-casing — confirmed by reading that logic directly (research D4).
