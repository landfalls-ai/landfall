import {
  CANVAS_END,
  CANVAS_MAX_INCIDENTS,
  CANVAS_START,
  landfallSectionOf,
  renderCanvasMarkdown,
  replaceLandfallSection,
  type CanvasIncidentSection,
} from '../src/canvas-markdown';

const section = (n: number, updatedAt: string): CanvasIncidentSection => ({
  incidentId: `inc-${n}`,
  title: `Incident ${n}`,
  severity: 'sev2',
  status: 'investigating',
  updatedAt: new Date(updatedAt),
  canvasUrl: `https://app.landfalls.ai/o/acme/incidents/inc-${n}#canvas`,
  widgets: [
    { id: 'w-b', title: 'Error rate', status: 'critical', headline: '12.4%', window: 'last 30m', order: 2 },
    { id: 'w-a', title: 'Latency p95', status: 'warning', headline: '840 ms', window: 'last 30m', order: 1 },
    { id: 'w-c', title: 'No order widget' },
  ],
});

describe('canvas markdown (T013)', () => {
  it('renders deterministically, widgets by position then id, incidents newest first', () => {
    const a = renderCanvasMarkdown([section(1, '2026-09-05T10:00:00Z'), section(2, '2026-09-05T11:00:00Z')]);
    const b = renderCanvasMarkdown([section(2, '2026-09-05T11:00:00Z'), section(1, '2026-09-05T10:00:00Z')]);
    expect(a).toBe(b);
    expect(a.startsWith(CANVAS_START)).toBe(true);
    expect(a.endsWith(CANVAS_END)).toBe(true);
    expect(a.indexOf('Incident 2')).toBeLessThan(a.indexOf('Incident 1'));
    expect(a.indexOf('Latency p95')).toBeLessThan(a.indexOf('Error rate'));
    expect(a.indexOf('Error rate')).toBeLessThan(a.indexOf('No order widget'));
    expect(a).toMatchSnapshot();
  });

  it('caps the number of incidents', () => {
    const many = Array.from({ length: 8 }, (_, i) => section(i, `2026-09-0${(i % 9) + 1}T00:00:00Z`));
    const out = renderCanvasMarkdown(many);
    expect(out.match(/^## Landfall/gm)).toHaveLength(CANVAS_MAX_INCIDENTS);
  });

  it('replaces only the marked block and preserves everything else byte for byte', () => {
    const doc = `# Team notes\n\nkeep me\n\n${CANVAS_START}\nold\n${CANVAS_END}\n\nand me\n`;
    const block = `${CANVAS_START}\nnew\n${CANVAS_END}`;
    const out = replaceLandfallSection(doc, block);
    expect(out).toBe(`# Team notes\n\nkeep me\n\n${block}\n\nand me\n`);
    expect(replaceLandfallSection(out, block)).toBe(out);
    expect(landfallSectionOf(out)).toBe(block);
  });

  it('appends when the markers are absent, including to an empty document', () => {
    const block = `${CANVAS_START}\nnew\n${CANVAS_END}`;
    expect(replaceLandfallSection('', block)).toBe(`${block}\n`);
    expect(replaceLandfallSection('# Notes', block)).toBe(`# Notes\n\n${block}\n`);
    expect(replaceLandfallSection('# Notes\n', block)).toBe(`# Notes\n\n${block}\n`);
    expect(landfallSectionOf('# Notes')).toBeNull();
  });

  it('a widget title cannot smuggle a live link through a pre-escaped backslash (PR #2185 review)', () => {
    const s = section(9, '2026-09-05T10:00:00Z');
    s.widgets = [{ id: 'w', title: '\\[click\\](https://evil.example)' }];
    const out = renderCanvasMarkdown([s]);
    expect(out).toContain('\\\\\\[click\\\\\\]');
    expect(out).not.toMatch(/(?<!\\)(?:\\\\)*\[click\]\(https:\/\/evil/);
  });
});
