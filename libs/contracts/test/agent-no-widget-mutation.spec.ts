// agent-no-widget-mutation.spec.ts — feature 20260903-101046 (US1, T022;
// research R6). The protected governance widget's "no prompt can remove it"
// guarantee is structural: NO agent-facing input schema and NO edge event
// builder names a widget id for mutation, and no remove/hide/reorder verb
// exists. This spec pins that, so adding one later is a deliberate red test.
//
// Lives here rather than in `libs/warroom-ui` (whose structural test covers
// the wall split) because that lib is browser-only and resolves neither
// `@landfall/contracts` nor `@landfall/edge-consolidation` under its jest.
import { AGENT_TOOL_INPUT_SCHEMAS, AddWidgetInputSchema, WidgetRequestSchema } from '../src';
import { contributionEvent } from '../../edge-consolidation/src/events';
import { CONTRIBUTION_KINDS, EDGE_EVENT_TYPES, type ActorRef } from '../../edge-consolidation/src/types';

const MUTATION_KEYS = ['widgetId', 'remove', 'reorder', 'hide', 'delete', 'order', 'position'];
const MUTATION_VERBS = /remove|reorder|hide|delete|unpin|update_canvas|move/i;

describe('no agent-facing surface can name a widget id for mutation (T022)', () => {
  it('AddWidgetInputSchema has no widgetId / remove / reorder keys', () => {
    const keys = Object.keys(AddWidgetInputSchema.shape);
    for (const k of MUTATION_KEYS) expect(keys).not.toContain(k);
    // 20260904-130050: the widget carries the same read as query_metric plus a window
    // and a grouping hint — still no id, no remove, no reorder.
    expect(keys.sort()).toEqual(['account', 'connection', 'groupBy', 'operation', 'params', 'rationale', 'resource', 'source', 'title', 'transform', 'widgetType', 'window']);
    // A widgetId slipped into the input is dropped, not accepted (zod strips unknown keys).
    const parsed = AddWidgetInputSchema.parse({ widgetType: 'stat', title: 't', resource: 'r', rationale: 'why', widgetId: 'gov', remove: true });
    expect(parsed).not.toHaveProperty('widgetId');
    expect(parsed).not.toHaveProperty('remove');
  });

  it('no registered agent tool input names a widget id or a mutation verb', () => {
    const toolNames = Object.keys(AGENT_TOOL_INPUT_SCHEMAS);
    expect(toolNames.length).toBeGreaterThan(0);
    for (const name of toolNames) expect(name).not.toMatch(MUTATION_VERBS);
    for (const schema of Object.values(AGENT_TOOL_INPUT_SCHEMAS)) {
      const shape = (schema as { shape?: Record<string, unknown> }).shape ?? {};
      for (const k of MUTATION_KEYS) expect(Object.keys(shape)).not.toContain(k);
    }
  });

  it('WidgetRequestSchema.widgetId is server-assigned on an ADD, never an agent input naming an existing widget', () => {
    // The only schema that carries a widgetId is the server-built widget
    // request (the id of the widget being created); it is not in any tool input.
    expect(Object.keys(WidgetRequestSchema.shape)).toContain('widgetId');
    for (const schema of Object.values(AGENT_TOOL_INPUT_SCHEMAS)) {
      expect(Object.keys((schema as { shape?: Record<string, unknown> }).shape ?? {})).not.toContain('widgetId');
    }
  });

  it('the edge contribution allowlist has no remove/reorder kind and no widget event type for mutation', () => {
    for (const kind of CONTRIBUTION_KINDS) expect(kind).not.toMatch(MUTATION_VERBS);
    for (const type of Object.values(EDGE_EVENT_TYPES)) expect(type).not.toMatch(MUTATION_VERBS);
  });

  it('the edge widget builder produces only allowlisted keys and drops any widgetId/remove/reorder field', () => {
    const actor: ActorRef = { humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'Ana', kind: 'member' };
    const built = contributionEvent(actor, '2026-09-03T00:00:00Z', 'widget', {
      widgetType: 'stat',
      title: 'p99',
      data: { v: 1 },
      widgetId: 'gov',
      remove: true,
      reorder: ['gov'],
      order: 0,
    });
    expect(built.type).toBe(EDGE_EVENT_TYPES.widget);
    const keys = Object.keys(built.payload);
    for (const k of MUTATION_KEYS) expect(keys).not.toContain(k);
    expect(keys.sort()).toEqual(
      ['agentInstanceId', 'at', 'data', 'displayName', 'edgeAgentLabel', 'humanActorId', 'kind', 'publishedVia', 'title', 'widgetType'].sort(),
    );
  });
});
