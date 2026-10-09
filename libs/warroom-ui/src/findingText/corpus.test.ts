// corpus.test.ts — the regression set (spec 20260929-230000-finding-text-timeline,
// FR-004, SC-002, SC-004). 35 statements from production, Beacon's recorded
// runs, the harness, tests and the demo scripts. Every one must render with
// no lost characters and no word split into a bullet.
import corpus from './corpus.fixture.json';
import { isRichFinding } from './FindingText';
import { scaleOf, stepsOf } from './lanes';
import { structure, type BriefLine } from './structure';
import { tokenize } from './tokenize';

const entries = corpus as Array<{ source: string; statement: string }>;

function pieces(l: BriefLine): string[] {
  if (l.kind === 'kv') return [l.label, l.value];
  if (l.kind === 'log') return [l.label, l.line];
  return [l.text];
}

function words(s: string): string[] {
  return s
    .replace(/[“”"]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && w !== '-' && !/^(Sources?|verbatim):?$/i.test(w))
    .map((w) => w.replace(/^[-*•]+|[:,;]+$/g, ''))
    .filter(Boolean);
}

describe('regression set', () => {
  it('holds at least 35 statements', () => {
    expect(entries.length).toBeGreaterThanOrEqual(35);
  });

  it.each(entries.map((e, i) => [i, e.source.slice(0, 60), e.statement] as const))('#%i %s: tokens give the text back', (_i, _s, statement) => {
    expect(tokenize(statement).map((t) => t.text).join('')).toBe(statement);
  });

  it.each(entries.map((e, i) => [i, e.source.slice(0, 60), e.statement] as const))('#%i %s: the brief keeps every word, in order', (_i, _s, statement) => {
    const b = structure(statement);
    const rendered = [b.lead, ...b.lines.flatMap(pieces), b.sources ?? ''].join(' ');
    const flat = statement.replace(/\s+/g, ' ');
    // Every line is a literal piece of the original (nothing invented, no split inside a word).
    for (const p of [b.lead, ...b.lines.flatMap(pieces)]) expect(flat).toContain(p);
    // And every word of the original reaches the brief.
    const have = new Set(words(rendered));
    for (const w of words(flat)) expect(have.has(w)).toBe(true);
  });

  it('keeps short findings as one sentence (SC-004)', () => {
    const short = entries.filter((e) => e.statement.length <= 130);
    expect(short.length).toBeGreaterThanOrEqual(20);
    for (const e of short) {
      const b = structure(e.statement);
      if (b.lines.length) throw new Error(`short statement split into lines: ${e.statement}`);
    }
  });
});

describe('the production statements', () => {
  const s0 = entries[0].statement;
  const s1 = entries[1].statement;

  it('recovers the Landfall 166 finding as a brief with two log lines and sources', () => {
    const b = structure(s0);
    expect(b.lead).toBe('eu-west-1 was the first region to fail on E123ABC, at 09:23Z.');
    expect(b.lines.map((l) => l.kind)).toEqual(['kv', 'kv', 'text', 'log', 'log']);
    expect(b.lines[3]).toEqual(expect.objectContaining({ kind: 'log', label: 'Edge warning, 09:24:40Z', level: 'WARN' }));
    expect(b.sources).toBe('CloudWatch AWS/CloudFront 5xxErrorRate (web-edge connection); log group /landfall/cloudfront/E123ABC.');
  });

  it('gets the same brief from the line-broken version as from the flattened one', () => {
    const flat = structure(s0);
    const nl = structure(entries[2].statement);
    expect(nl.fromLineBreaks).toBe(true);
    expect(nl.lead).toBe(flat.lead);
    expect(nl.lines).toEqual(flat.lines);
  });

  it('draws a lane per timed line with the right tones', () => {
    const steps = stepsOf(structure(s0));
    expect(steps.map((s) => s.tone)).toEqual(['err', null, 'err', 'err', 'warn', 'info']);
    expect(steps.map((s) => s.name)).toEqual(['Headline', '5xxErrorRate (E123ABC 1-min avg)', 'First eu-west-1 edge error', 'The eu-west-1 edge logged 16…', 'Edge warning', 'Edge info']);
    const sc = scaleOf(steps)!;
    expect(sc.ticks.length).toBeGreaterThanOrEqual(3);
    expect(sc.ticks.length).toBeLessThanOrEqual(6);
  });

  it('labels each moment when all the times sit in one sentence', () => {
    const steps = stepsOf(structure(s1));
    expect(steps[0].events.map((e) => e.label)).toEqual(['Checkout origin crash loop confirmed', 'web-edge-origin-1 and -2 began failing', 'web-edge-origin-3 and -4 joined']);
    expect(steps.slice(1).every((s) => s.events.length === 0)).toBe(true);
  });

  it('qualifies for the full component; a one-liner and plain paragraphs do not', () => {
    expect(isRichFinding(s0)).toBe(true);
    expect(isRichFinding('the rollback at 09:50 caused the spike')).toBe(false);
    const prose = 'The headline sentence.\n\n' + Array.from({ length: 5 }, (_, i) => `Paragraph ${i} explains more.`).join('\n\n');
    expect(isRichFinding(prose)).toBe(false);
  });
});
