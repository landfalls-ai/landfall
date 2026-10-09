// The widget payload travels in a result's `_meta`, and it goes through the SAME gate
// as everything else (feature 20260921-160000). The first plan proposed the envelope
// precisely because it sits outside the text serializer; the design review caught that
// this would have made it the one payload in the connector to skip redaction.
import { serializeToolMeta } from '../src';

describe('serializeToolMeta', () => {
  it('masks a module hash instead of throwing on it', () => {
    // The real tripwire. A widget legitimately carries `sha256:<64 hex>` from the
    // signing step, and the opaque-token assertion matches any 64-plus hex run, so a
    // gate that asserted first would reject an honest canvas.
    const hash = 'a'.repeat(64);
    const out = serializeToolMeta({ widgets: [{ id: 'w-5xx', provenance: { sha256: `sha256:${hash}` } }] }) as {
      widgets: Array<{ provenance: { sha256: string } }>;
    };
    expect(out.widgets[0].provenance.sha256).toBe('sha256:[hash]');
    expect(JSON.stringify(out)).not.toContain(hash);
  });

  it('masks raw identifiers the same way the text path does', () => {
    const out = serializeToolMeta({ note: 'incident 019fb74a-f5a3-7f40-92ca-d30af26ff766 opened' }) as { note: string };
    expect(out.note).toContain('[uuid]');
  });

  it('still DROPS key-shaped secrets rather than masking them', () => {
    const out = serializeToolMeta({ widgets: [], tenantId: 't-1', token: 'secret', apiKey: 'k' }) as Record<string, unknown>;
    expect(out).not.toHaveProperty('tenantId');
    expect(out).not.toHaveProperty('token');
    expect(out).not.toHaveProperty('apiKey');
  });

  it('leaves ordinary widget data untouched', () => {
    const data = { series: [{ label: '5xx', points: [{ t: '2026-09-21T00:00:00Z', v: 1.5 }] }] };
    const out = serializeToolMeta({ widgets: [{ id: 'w', type: 'chart', title: '5xx', data }] }) as {
      widgets: Array<{ data: typeof data }>;
    };
    expect(out.widgets[0].data).toEqual(data);
  });
});
