# Contract: `codeFinding` widget type

**Revision note (2026-08-18)**: corrected after the senior design review found that widening `libs/contracts`'s `WidgetTypeSchema` alone is inert at runtime (it's imported by nothing outside its own test), and that a "WidgetCard.tsx exhaustiveness check on `WidgetTypeDto`" claim was wrong (no such check exists — `WidgetVM.type` is a plain string). See `research.md` D4.

## Two enums, both must change (corrected — the original draft named only one)

1. `WidgetTypeSchema` (`libs/contracts/src/dto/agent.ts:10`) — the documented/typed contract, worth keeping in sync for anyone reading `libs/contracts` as the source of truth, but confirmed NOT enforced anywhere at runtime beyond its own test file:

```ts
export const WidgetTypeSchema = z.enum(['chart', 'stat', 'table', 'logView', 'timeline', 'codeFinding']);
```

2. `libs/diagnosis-agent/src/tools.mjs:125` — the ACTUALLY-ENFORCED, hand-duplicated copy the agent's own tool call is validated against:

```js
z.enum(['chart', 'stat', 'table', 'logView', 'timeline', 'codeFinding'])
```

Both must be updated together, or a `codeFinding` widget request from the engine will fail its own tool-input validation regardless of what `libs/contracts` says.

## `CodeFindingWidgetPayloadSchema` (new, unchanged in substance from the original draft)

```ts
export const CodeFindingWidgetPayloadSchema = z.object({
  codeRef: CodeRefSchema,           // libs/contracts/src/dto/agent.ts:36-46 (corrected line range) — reused verbatim
  snippet: z.object({
    lines: z.array(z.string()),
    startLine: z.number().int().positive(),
  }),
  findingSeq: z.number().int(),     // the agent.finding/edge.finding event this widget presents
});
```

## Emission

Skips the query-execution pipeline stages that exist for metric-query widgets (`agent.widget.codegen`/`.validated`/`.signed` — confirmed real, `diagnosis.service.ts:513-556`) — goes straight from `agent.widget.requested` to `agent.widget.executed`, the same shortcut the existing static status widget (`STATUS_WIDGET_TYPE`) already takes. `agent.widget.executed`'s `data` field carries the `CodeFindingWidgetPayloadSchema` shape above.

**Producer, corrected — left open, not asserted**: today, only the EDGE path (`libs/edge-consolidation/src/events.ts:65,70`) produces `codeRef`-carrying findings; the diagnosis-agent engine does not yet reference `codeRef` anywhere in `libs/diagnosis-agent/src`. This widget type is buildable and testable against the edge path alone (the spec's US4 Independent Test already allows "Beacon (or a joined edge agent)"); whether the engine itself gains this ability too is a Phase 2 tasking decision.

## Frontend rendering (the one claim that checked out clean, re-confirmed)

`WidgetCard.tsx`'s `body()` switch (`apps/web/src/widgets/WidgetCard.tsx:88-101`) is keyed on `WidgetVM.type`, a plain `string` (`apps/web/src/widgets/types.ts:63` — corrected: NOT `WidgetTypeDto`, no exhaustiveness-check coupling to `libs/contracts` exists). Adding:

```ts
case 'codeFinding':
  return <CodeFindingBody data={w.data} />;
```

is genuinely simple, independently re-verified. `CodeFindingBody` (new component, `apps/web/src/widgets/bodies/`) renders the snippet with line numbers and a permalink built the same way `messageRenderers.tsx`'s `codeRefLabel()` already works for the chat-message badge (`messageRenderers.tsx:24`, confirmed real and exported), so the widget and the badge render identical link text/target for the same `codeRef`.

No `moduleId` is set on this widget, so `WidgetCard.tsx`'s existing status-badge logic (`WidgetCard.tsx:57-59`) already correctly shows "rendered · not live" with zero new special-casing — re-confirmed by the review independently of the original draft's claim.
