# Contract: ContextFrame and agent-facing surfaces

## `ContextFrame` (libs/context-frame/src/types.ts) additive fields

```ts
interface ContextFrame {
  // …existing
  attachments?: Array<{
    seq: number;
    kind: 'repo' | 'component' | 'source' | 'window' | 'artifact' | 'past_incident';
    ref: Record<string, string>;
    label: string;
    by: { humanActorId: string; displayName?: string };
    stale?: boolean;
  }>;
  instructions?: { version: number; body: string; componentSections: Record<string, string> };
  listening?: boolean;
  focus?: { focus: string; by: { humanActorId: string; displayName?: string } };
}
```

`assembleFrame` stays pure: attachments come from `projectAttachments(events)` and the server
passes `instructions` through `AssembleFrameOptions`. The manager brief (`libs/mcp-gateway`)
does not receive any of these fields.

## `get_brief` (apps/edge/src/mcp-serve/main.ts)

The handler picks named keys (`main.ts:325-332`), so the four fields are added to that pick
explicitly; they are returned when present, plus one line in the existing note: "The room has attached context; scope your reads to it unless the person says
otherwise."

## `share_with_room` (existing)

`confidence: 'low' | 'medium' | 'high'` is unchanged on the wire; the web maps it to the ladder
(`low` → observation, `medium` → supported by context, `high` → validated).

## Run options (libs/diagnosis-agent/src/runner.mjs)

```js
runInvestigation(ctx, ports, { model, cancelSignal, orgInstructions, focus, scope, runbooks })
// scope: { component?: { title, elementKey, dependencies: string[] }, window?: { since, until },
//          repos?: Array<{ owner, repo, service? }>, sources?: string[], artifacts?: string[], pastIncidents?: string[] }
// runbooks: Array<{ url, text }>   // text ≤ 20 000 chars, fenced as DATA
```

`ports.narrate` accepts `{ kind: 'step', text }` in addition to the existing kinds.
