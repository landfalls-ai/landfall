// Fallback here is STRUCTURAL, not negotiated (feature 20260921-160000, research R2).
// The server never inspects a client's capabilities — it cannot, against a per-request
// stateless transport — so the guarantee is that the text content is untouched and the
// UI is purely additive. That is exactly what these assert.
import { dispatchTool, UI_CANVAS_URI, type IncidentReader, type SessionScope } from '../src';

const scope = { tenantId: 't1', slug: 'acme', sub: 'u1', grantId: 'g1', scopes: ['mcp:read'] } as unknown as SessionScope;

const baseReader = {
  lookup: async () => [{ incidentId: 'i1', ref: { displayId: 'Acme 42', title: 'CloudFront 5xx', number: 42 }, lifecycle: 'open' }],
  status: async () => ({ incident: 'Acme 42', title: 'CloudFront 5xx', lifecycle: 'open', phase: 'investigating', openSuggestion: false }),
} as unknown as IncidentReader;

const call = (reader: IncidentReader) => dispatchTool('get_incident_status', { incident: 'Acme 42' }, scope, reader);

describe('the UI resource is additive', () => {
  it('leaves the text content byte-identical when a canvas exists', async () => {
    const withoutCanvas = await call(baseReader);
    const withCanvas = await call({
      ...baseReader,
      canvas: async () => ({
        incident: 'Acme 42',
        title: 'CloudFront 5xx',
        widgets: [{ id: 'w-5xx', type: 'chart', title: '5xx rate', status: 'rendered', data: { series: [] } }],
        pinnedCount: 0,
        totalWidgets: 1,
      }),
    } as unknown as IncidentReader);

    // The whole fallback guarantee in one assertion: a host that ignores `_meta`
    // sees precisely what it saw before this feature existed.
    expect(withCanvas.content).toEqual(withoutCanvas.content);
    expect(withCanvas._meta?.ui).toEqual({ resourceUri: UI_CANVAS_URI });
  });

  it('attaches nothing when the reader cannot render a canvas', async () => {
    const res = await call(baseReader);
    expect(res._meta).toBeUndefined();
  });

  it('attaches nothing when the canvas is empty, rather than an empty frame', async () => {
    const res = await call({
      ...baseReader,
      canvas: async () => ({ incident: 'Acme 42', title: 't', widgets: [], pinnedCount: 0, totalWidgets: 0 }),
    } as unknown as IncidentReader);
    expect(res._meta).toBeUndefined();
  });

  it('survives a canvas read that throws, still answering with the text', async () => {
    const res = await call({
      ...baseReader,
      canvas: async () => {
        throw new Error('widget data unavailable');
      },
    } as unknown as IncidentReader);
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain('Acme 42');
    expect(res._meta).toBeUndefined();
  });

  it('redacts the canvas payload like every other result', async () => {
    const res = await call({
      ...baseReader,
      canvas: async () => ({
        incident: 'Acme 42',
        title: 't',
        widgets: [{ id: 'w', type: 'chart', title: 'c', status: 'rendered', data: { sha256: `sha256:${'a'.repeat(64)}` } }],
        pinnedCount: 0,
        totalWidgets: 1,
      }),
    } as unknown as IncidentReader);
    expect(JSON.stringify(res._meta)).not.toContain('a'.repeat(64));
    expect(JSON.stringify(res._meta)).toContain('[hash]');
  });
});
