// The end-to-end shape check that was missing, and whose absence let a non-functional
// headline feature pass CI twice (feature 20260921-160000).
//
// The server writes the canvas under `_meta['ai.landfalls/canvas']`. The frame's reader
// originally inspected `structuredContent` and `payload` — three fields nothing in this
// codebase ever writes — so it always found nothing, `readPayload(null)` returned null,
// and the rendered frame sat on "Waiting for the incident…" forever. Every unit test on
// both sides passed, because each side was only ever tested against its own hand-built
// fixture.
//
// This suite is deliberately on the SERVER side, where the envelope is produced, and it
// asserts the contract by NAME rather than by a hand-written literal. The frame has the
// matching test; between them the two ends can no longer drift silently.
import { dispatchTool, UI_CANVAS_URI, type IncidentReader, type SessionScope } from '../src';

const scope = { tenantId: 't1', slug: 'acme', sub: 'u1', grantId: 'g1', scopes: ['mcp:read'] } as unknown as SessionScope;

/** The key `libs/warroom-ui/src/mcp-app/bridge.ts` reads. Hard-coded on purpose: the
 *  two packages cannot import each other, so this literal IS the contract, and a test
 *  that derived it from the writer could never catch the writer changing. */
const CANVAS_META_KEY = 'ai.landfalls/canvas';

const reader = {
  lookup: async () => [{ incidentId: 'inc-42', ref: { displayId: 'Acme 42', title: 'CloudFront 5xx', number: 42 }, lifecycle: 'open' }],
  status: async () => ({ incident: 'Acme 42', title: 'CloudFront 5xx', lifecycle: 'open', phase: 'investigating', openSuggestion: false }),
  canvas: async () => ({
    incident: 'Acme 42',
    title: 'CloudFront 5xx',
    widgets: [{ id: 'w-5xx', type: 'chart', title: '5xx rate', status: 'rendered', data: { series: [{ label: '5xx', points: [] }] } }],
    pinnedCount: 0,
    totalWidgets: 1,
  }),
} as unknown as IncidentReader;

const call = () => dispatchTool('get_incident_status', { incident: 'Acme 42' }, scope, reader);

describe('the envelope the frame actually reads', () => {
  it('writes the canvas under the exact key the frame looks for', async () => {
    const res = await call();
    const meta = res._meta as Record<string, unknown> | undefined;
    expect(meta).toBeDefined();
    expect(meta?.[CANVAS_META_KEY]).toBeDefined();
  });

  it('points at the resource under the extension’s own key', async () => {
    const res = await call();
    expect((res._meta as Record<string, unknown>).ui).toEqual({ resourceUri: UI_CANVAS_URI });
  });

  it('carries NO incident id, because the identity guardrail forbids one', () => {
    // The review asked why the link never appears. This is the answer, asserted: the
    // id a link needs is on the raw-identifier drop list by name, `redact.ts` records
    // that exempting it was a real guardrail violation, and the card therefore has no
    // link rather than the guardrail having a hole.
    return call().then((res) => {
      const canvas = (res._meta as Record<string, unknown>)[CANVAS_META_KEY] as Record<string, unknown>;
      expect(canvas.incidentId).toBeUndefined();
      expect(canvas.baseUrl).toBeUndefined();
      expect(JSON.stringify(canvas)).not.toContain('inc-42');
    });
  });

  it('carries the cards themselves, with their data', async () => {
    const res = await call();
    const canvas = (res._meta as Record<string, unknown>)[CANVAS_META_KEY] as { widgets: Array<Record<string, unknown>> };
    expect(canvas.widgets).toHaveLength(1);
    expect(canvas.widgets[0].data).toEqual({ series: [{ label: '5xx', points: [] }] });
  });

  it('names the incident the way the rest of the connector does', async () => {
    const res = await call();
    const canvas = (res._meta as Record<string, unknown>)[CANVAS_META_KEY] as Record<string, unknown>;
    expect(canvas.incident).toBe('Acme 42');
  });
});
