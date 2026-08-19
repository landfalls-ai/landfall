# Contract: `codeFinding` widget type

**Revision note (2026-08-19, follow-up)**: closes the gap D4 (below) deliberately left open. The live diagnosis-agent's `post_finding` tool (`libs/diagnosis-agent/src/tools.mjs`) now accepts the SAME `codeRef` + a new optional `snippet` field the edge path already used — reusing `CodeRefSchema`/`CodeSnippetSchema` (`libs/contracts`) verbatim, not a parallel shape. `permalink` is NEVER accepted from the model; it's always computed server-side, in the tool's own callback, by a pure helper (`libs/diagnosis-agent/src/github-permalink.mjs`) from owner/repo/ref/path/lineStart/lineEnd — the same "server computes URLs from trusted primitives, never trusts the model to build one" posture this codebase applies elsewhere. `apps/core-api/src/diagnosis/code-finding-widget-events.ts` (new, pure) is the ONE place the `agent.widget.requested`/`.executed` payload pair is built, shared by all three producers now: `edge.service.ts` (refactored to use it, behavior-unchanged, its own test suite re-verified green), `diagnosis.service.ts`'s full-investigation `finding` port, and `chat-reaction.service.ts`'s directed-chat-reply `finding` port. Motivated by a real live observation: a directed chat reply asked to find specific code pasted an entire decoded file into one giant chat paragraph instead of surfacing it as a widget — `answer.mjs`'s `DIRECTED_ANSWER_SYSTEM_PROMPT` and `system-prompt.mjs`'s `SYSTEM_PROMPT` were both updated to instruct the model to use `post_finding`'s codeRef/snippet instead of pasting code into prose.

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

**Producer — closed by the 2026-08-19 follow-up above**: originally, only the EDGE path (`libs/edge-consolidation/src/events.ts:65,70`) produced `codeRef`-carrying findings; the diagnosis-agent engine did not yet reference `codeRef` anywhere in `libs/diagnosis-agent/src`. As of the follow-up, the live engine's own `post_finding` tool call is a second, equally-real producer — both a full investigation (`diagnosis.service.ts`) and a single directed chat reply (`chat-reaction.service.ts`) can emit this widget directly.

## Frontend rendering (the one claim that checked out clean, re-confirmed)

`WidgetCard.tsx`'s `body()` switch (`apps/web/src/widgets/WidgetCard.tsx:88-101`) is keyed on `WidgetVM.type`, a plain `string` (`apps/web/src/widgets/types.ts:63` — corrected: NOT `WidgetTypeDto`, no exhaustiveness-check coupling to `libs/contracts` exists). Adding:

```ts
case 'codeFinding':
  return <CodeFindingBody data={w.data} />;
```

is genuinely simple, independently re-verified. `CodeFindingBody` (new component, `apps/web/src/widgets/bodies/`) renders the snippet with line numbers and a permalink built the same way `messageRenderers.tsx`'s `codeRefLabel()` already works for the chat-message badge (`messageRenderers.tsx:24`, confirmed real and exported), so the widget and the badge render identical link text/target for the same `codeRef`.

No `moduleId` is set on this widget, so `WidgetCard.tsx`'s existing status-badge logic (`WidgetCard.tsx:57-59`) already correctly shows "rendered · not live" with zero new special-casing — re-confirmed by the review independently of the original draft's claim.
