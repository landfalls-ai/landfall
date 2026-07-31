// issue.spec.ts — the rendered body contains both windows, the baseline,
// relative + absolute drop, z, and every threshold (FR-015); two renders of
// the same verdict are byte-identical (FR-014).
import { renderIssueTitle, renderIssueBody } from '../src/issue';
import { renderMarker, fingerprint } from '../src/fingerprint';
import { detectStep } from '../src/detect';
import { DEFAULT_THRESHOLDS } from '../src/thresholds';
import { FIXTURE_TRANSITION, fixtureCounts } from './fixtures';

function toByWindow(counts: ReturnType<typeof fixtureCounts>) {
  return {
    W1: counts.find((c) => c.window.label === 'W1')!,
    W2: counts.find((c) => c.window.label === 'W2')!,
    BASELINE: counts.find((c) => c.window.label === 'BASELINE')!,
  };
}

describe('renderIssueTitle', () => {
  it('matches the contracts/watcher-issue.md §5 shape', () => {
    const result = detectStep(FIXTURE_TRANSITION, toByWindow(fixtureCounts('regressed')), DEFAULT_THRESHOLDS);
    const title = renderIssueTitle(result);
    expect(title).toBe('Funnel regression: landing.cta_clicked → signup.completed (-44.7%)');
  });
});

describe('renderIssueBody', () => {
  const result = detectStep(FIXTURE_TRANSITION, toByWindow(fixtureCounts('regressed')), DEFAULT_THRESHOLDS);
  const body = renderIssueBody(result, DEFAULT_THRESHOLDS);

  it('embeds the exact-matchable fingerprint marker (FR-009)', () => {
    expect(body).toContain(renderMarker(fingerprint(FIXTURE_TRANSITION)));
  });

  it('contains both windows', () => {
    expect(body).toMatch(/W1 \(most recent 7d\)/);
    expect(body).toMatch(/W2 \(prior 7d\)/);
    expect(body).toContain('1,204');
    expect(body).toContain('1,131');
  });

  it('contains the baseline', () => {
    expect(body).toContain('Baseline (28d)');
    expect(body).toContain('4,880');
  });

  it('contains the relative and absolute drop', () => {
    expect(body).toMatch(/Relative drop:.*44\.7%/);
    expect(body).toMatch(/Absolute drop:.*6\.5 pp/);
  });

  it('contains z', () => {
    expect(body).toMatch(/z = \*\*\d+\.\d{2}\*\*/);
  });

  it('contains every threshold applied', () => {
    for (const needle of [
      String(DEFAULT_THRESHOLDS.minWindowEntries),
      String(DEFAULT_THRESHOLDS.minBaselineEntries),
      String(DEFAULT_THRESHOLDS.minZ),
      String(DEFAULT_THRESHOLDS.sustainedWindows),
      String(DEFAULT_THRESHOLDS.conversionWindowHours),
    ]) {
      expect(body).toContain(needle);
    }
  });

  it('contains a rule-derived (not generated) suggested next step', () => {
    expect(body).toMatch(/## Suggested next step/);
    expect(body).toContain('did not finish signing up');
  });

  it('never changes anything — the body says so explicitly (FR-008)', () => {
    expect(body).toMatch(/proposes only; nothing has been changed/);
  });

  it('is byte-identical across two renders of the same verdict (FR-014)', () => {
    const again = renderIssueBody(result, DEFAULT_THRESHOLDS);
    expect(again).toBe(body);
  });

  it('title is byte-identical across two renders too', () => {
    expect(renderIssueTitle(result)).toBe(renderIssueTitle(result));
  });
});
