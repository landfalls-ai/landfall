// FindingText.test.tsx — the brief and its timeline, as a person first sees
// them (spec 20260929-230000-finding-text-timeline, FR-005 to FR-014).
// String renders: the reading highlight is exercised through `initialActive`.
import { renderToStaticMarkup } from 'react-dom/server';

import corpus from './corpus.fixture.json';
import { FindingText, findingSummary, isRichFinding } from './FindingText';

const entries = corpus as Array<{ source: string; statement: string }>;
const LONG = entries[0].statement;
const CRASH = entries[1].statement;

function render(props: Partial<React.ComponentProps<typeof FindingText>> & { text: string }): string {
  return renderToStaticMarkup(<FindingText {...props} />);
}

describe('<FindingText>', () => {
  it('shows a long finding as a headline, numbered lines, log blocks and sources (FR-005)', () => {
    const html = render({ text: LONG });
    expect(html).toContain('class="ft-lead"');
    expect((html.match(/data-ft-step=/g) ?? []).length).toBe(6);
    expect((html.match(/class="ft-term"/g) ?? []).length).toBe(2);
    expect(html).toContain('ft-lv--WARN');
    expect(html).toContain('ft-sources');
    expect(html).toContain('class="ft-kv-k"');
  });

  it('marks tokens as copyable text (FR-006)', () => {
    const html = render({ text: LONG });
    expect(html).toContain('ft-tk--status ft-s5');
    expect(html).toMatch(/ft-tk--ip[^>]*>10\.20\.1\.11<span class="ft-port">:8080<\/span>/);
    expect(html).toContain('title="HTTP status · click to copy"');
    expect(html).not.toContain('dangerouslySetInnerHTML');
  });

  it('draws a timeline with a numbered, coloured lane per timed line (FR-008, FR-010)', () => {
    const html = render({ text: LONG });
    expect(html).toContain('data-testid="finding-timeline"');
    expect((html.match(/<g class="ft-lane/g) ?? []).length).toBe(6);
    expect(html).toContain('class="ft-lane ft-t-err"');
    expect(html).toContain('class="ft-lane ft-t-warn"');
    // Gridlines run unbroken from the first lane to the last; each axis time sits under its own.
    expect(html).toMatch(/class="ft-gl"[^>]*y1="18" y2="150"/);
    expect(html).toMatch(/class="ft-axis"[^>]*>09:15</);
  });

  it("draws the plan's picture: thin bars, faint durations over long bars, no time beside a circle", () => {
    const html = render({ text: LONG });
    expect(html).toMatch(/class="ft-bar"[^>]*height="6"/);
    expect(html).toMatch(/class="ft-w ft-w--duration"[^>]*>9 min</);
    expect(html).toMatch(/class="ft-w ft-w--duration"[^>]*>8 min</);
    expect(html).not.toMatch(/>09:23:37<\/text>/);
  });

  it('marks the line being read and puts the cursor at its first time (FR-012)', () => {
    const html = render({ text: LONG, initialActive: 2 });
    expect(html).toMatch(/ft-row ft-row--kv ft-on" data-ft-step="2"/);
    // The cursor's time sits on the axis, where the reader looks for times.
    expect(html).toMatch(/<g class="ft-cursor">[^]*>09:23:37<\/text>/);
    expect(html).toContain('ft-reading');
  });

  it('labels each moment when one sentence holds all the times (FR-009)', () => {
    const html = render({ text: CRASH });
    expect((html.match(/<g class="ft-lane/g) ?? []).length).toBe(1);
    expect(html).toContain('web-edge-origin-3 and -4 joined');
  });

  it('pins by default and can be told not to (FR-011)', () => {
    expect(render({ text: LONG })).toContain('class="ft ft--sticky"');
    expect(render({ text: LONG, sticky: false })).toContain('class="ft"');
  });

  it('shows a short finding as its sentence, with no switch, lines or timeline (SC-004)', () => {
    const html = render({ text: 'the rollback at 09:50 caused the spike' });
    expect(html).not.toContain('Show original text');
    expect(html).not.toContain('finding-timeline');
    expect(html).not.toContain('ft-num');
    expect(html).toContain('ft-tk--time');
  });

  it('shows the exact stored words when "Show original text" is on (FR-007)', () => {
    const html = render({ text: LONG, original: 'stored words', initialShowOriginal: true });
    expect(html).toContain('<p class="ft-raw">stored words</p>');
    expect(html).not.toContain('finding-timeline');
  });

  it('can leave the headline to its host (chat)', () => {
    const html = render({ text: LONG, showLead: false });
    expect(html).not.toContain('class="ft-lead"');
    expect((html.match(/data-ft-step=/g) ?? []).length).toBe(5);
  });

  it('keeps every token as text, never markup, for hostile input', () => {
    const html = render({ text: 'Status: <img src=x onerror=alert(1)> at 09:10 - Other: <script>x</script> at 09:20' });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;img');
  });
});

describe('helpers', () => {
  it('says which findings get the full component', () => {
    expect(isRichFinding(LONG)).toBe(true);
    expect(isRichFinding(CRASH)).toBe(true);
    expect(isRichFinding('edge-3 was drained at 10:01')).toBe(false);
  });
  it('summarises a finding for a fold', () => {
    expect(findingSummary(LONG)).toBe('6 lines · 09:12 to 09:32 UTC');
  });
});
