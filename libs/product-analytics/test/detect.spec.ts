// detect.spec.ts — each fixture yields its expected verdict; every gate
// G1–G6 has a passing and a failing case; detectAll is deterministic
// (FR-010, FR-014, SC-007: same input twice -> deep-equal output).
import { detectStep, detectAll } from '../src/detect';
import { DEFAULT_THRESHOLDS } from '../src/thresholds';
import { GOLDEN_PATH_STEPS, GOLDEN_PATH_TRANSITIONS } from '../src/funnels';
import type { StepCounts } from '../src/ports';
import { FIXTURE_TRANSITION, FIXTURE_WINDOWS, fixtureCounts } from './fixtures';

const TENANT_KEYS = /tenant|organization|org_id|orgid|tenant_id|tenantid/i;

const T = DEFAULT_THRESHOLDS;

function toByWindow(counts: StepCounts[]) {
  return {
    W1: counts.find((c) => c.window.label === 'W1')!,
    W2: counts.find((c) => c.window.label === 'W2')!,
    BASELINE: counts.find((c) => c.window.label === 'BASELINE')!,
  };
}

describe('detectStep — fixture verdicts', () => {
  it('ok fixture -> ok', () => {
    const result = detectStep(FIXTURE_TRANSITION, toByWindow(fixtureCounts('ok')), T);
    expect(result.verdict).toBe('ok');
  });

  it('regressed fixture -> regression, with both windows passing every gate', () => {
    const result = detectStep(FIXTURE_TRANSITION, toByWindow(fixtureCounts('regressed')), T);
    expect(result.verdict).toBe('regression');
    expect(result.perWindow.every((w) => w.gatesPassed)).toBe(true);
    expect(result.relativeDrop).toBeGreaterThan(T.relativeDropMax === 0 ? 0 : 1 - T.relativeDropMax);
    expect(result.absoluteDrop).toBeGreaterThanOrEqual(T.absoluteDropMin);
    expect(result.z).toBeGreaterThanOrEqual(T.minZ);
  });

  it('low-volume fixture -> insufficient-data (G1)', () => {
    const result = detectStep(FIXTURE_TRANSITION, toByWindow(fixtureCounts('low-volume')), T);
    expect(result.verdict).toBe('insufficient-data');
    expect(result.perWindow.map((w) => w.failedGate)).toEqual(['G1', 'G1']);
  });

  it('outage fixture -> volume-anomaly (G3), never a regression', () => {
    const result = detectStep(FIXTURE_TRANSITION, toByWindow(fixtureCounts('outage')), T);
    expect(result.verdict).toBe('volume-anomaly');
    expect(result.perWindow.map((w) => w.failedGate)).toEqual(['G3', 'G3']);
  });

  it('recovered fixture -> ok, not a regression', () => {
    const result = detectStep(FIXTURE_TRANSITION, toByWindow(fixtureCounts('recovered')), T);
    expect(result.verdict).not.toBe('regression');
  });
});

describe('detectStep — G1 (minimum window volume)', () => {
  const baseline: StepCounts = {
    transition: FIXTURE_TRANSITION,
    window: FIXTURE_WINDOWS.BASELINE,
    entries: 4000,
    conversions: 800,
  };

  it('passes at exactly the floor', () => {
    const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 200, conversions: 40 };
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).not.toBe('G1');
  });

  it('fails one below the floor', () => {
    const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 199, conversions: 40 };
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).toBe('G1');
    expect(result.verdict).toBe('insufficient-data');
  });
});

describe('detectStep — G2 (minimum baseline volume)', () => {
  const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 300, conversions: 60 };

  it('passes at exactly the floor (800 entries, 20 conversions)', () => {
    const baseline: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.BASELINE, entries: 800, conversions: 20 };
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).not.toBe('G2');
  });

  it('fails one entry below the floor', () => {
    const baseline: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.BASELINE, entries: 799, conversions: 20 };
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).toBe('G2');
    expect(result.verdict).toBe('insufficient-data');
  });

  it('fails one conversion below the floor even with enough entries', () => {
    const baseline: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.BASELINE, entries: 900, conversions: 19 };
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).toBe('G2');
  });
});

describe('detectStep — G3 (volume-anomaly guard)', () => {
  // baseline 4880 entries -> per-7d rate = 1220; floor = 0.5 * 1220 = 610.
  const baseline: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.BASELINE, entries: 4880, conversions: 704 };

  it('passes at exactly the floor', () => {
    const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 610, conversions: 88 };
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).not.toBe('G3');
  });

  it('fails one below the floor', () => {
    const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 609, conversions: 88 };
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).toBe('G3');
    expect(result.verdict).toBe('volume-anomaly');
  });
});

describe('detectStep — G4 (relative drop) and G5 (absolute drop)', () => {
  const baseline: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.BASELINE, entries: 4000, conversions: 800 }; // 20%

  it('G4 fails when the relative drop is under 30% (small absolute drop too)', () => {
    // 20% -> 18% is only a 10% relative drop and a 2pp absolute drop.
    const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 1000, conversions: 180 };
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).toBe('G4');
  });

  it('G5 fails when the absolute drop is under 5pp even though relative drop looks big (low base rate)', () => {
    // 4% -> 2.7% is a ~32.5% relative drop but only 1.3pp absolute.
    const lowBaseRate: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.BASELINE, entries: 4000, conversions: 160 }; // 4%
    const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 1000, conversions: 27 }; // 2.7%
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: lowBaseRate }, T);
    expect(result.perWindow[0].failedGate).toBe('G5');
  });

  it('G4 and G5 both pass on a genuine large drop', () => {
    const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 1204, conversions: 96 }; // 7.97%
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).not.toBe('G4');
    expect(result.perWindow[0].failedGate).not.toBe('G5');
  });
});

describe('detectStep — G6 (statistical significance)', () => {
  it('fails when the drop clears G4/G5 but the sample is too small to be significant', () => {
    const baseline: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.BASELINE, entries: 800, conversions: 160 }; // 20%
    const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 200, conversions: 27 }; // 13.5% — clears G4 (<=14%) and G5 (6.5pp) with margin, z ~2.1
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).toBe('G6');
    expect(result.verdict).toBe('ok');
  });

  it('passes on a large, well-powered sample', () => {
    const baseline: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.BASELINE, entries: 4880, conversions: 704 };
    const w: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 1204, conversions: 96 };
    const result = detectStep(FIXTURE_TRANSITION, { W1: w, W2: w, BASELINE: baseline }, T);
    expect(result.perWindow[0].failedGate).not.toBe('G6');
  });
});

describe('detectStep — regression requires BOTH windows to pass every gate', () => {
  it('is only ok, not regression, when W1 regresses but W2 does not', () => {
    const baseline: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.BASELINE, entries: 4880, conversions: 704 };
    const regressedWindow: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W1, entries: 1204, conversions: 96 };
    const healthyWindow: StepCounts = { transition: FIXTURE_TRANSITION, window: FIXTURE_WINDOWS.W2, entries: 1131, conversions: 226 }; // ~20%, no drop
    const result = detectStep(FIXTURE_TRANSITION, { W1: regressedWindow, W2: healthyWindow, BASELINE: baseline }, T);
    expect(result.verdict).not.toBe('regression');
  });
});

describe('detectAll — determinism (FR-014 / SC-007)', () => {
  it('produces byte-identical (deep-equal) verdicts across two runs over identical input', () => {
    const counts = fixtureCounts('regressed').map((c) => ({ ...c }));
    const first = detectAll(counts, T);
    const second = detectAll(counts, T);
    expect(second).toEqual(first);
  });

  it('groups a flat StepCounts[] by transition and evaluates each independently', () => {
    const secondTransition = { funnelId: 'golden-path', from: 'org.created', to: 'onboarding.completed' } as const;
    const counts = [
      ...fixtureCounts('regressed'),
      ...fixtureCounts('ok').map((c) => ({ ...c, transition: secondTransition })),
    ];
    const results = detectAll(counts, T);
    expect(results).toHaveLength(2);
    const byKey = new Map(results.map((r) => [`${r.transition.from}>${r.transition.to}`, r]));
    expect(byKey.get('landing.cta_clicked>signup.completed')?.verdict).toBe('regression');
    expect(byKey.get('org.created>onboarding.completed')?.verdict).toBe('ok');
  });
});

describe('FR-012 — global aggregation only, no tenant/org dimension', () => {
  it('the funnel definition exposes no per-tenant grouping', () => {
    for (const step of GOLDEN_PATH_STEPS) {
      expect(step).not.toMatch(TENANT_KEYS);
    }
    for (const transition of GOLDEN_PATH_TRANSITIONS) {
      expect(Object.keys(transition)).toEqual(['funnelId', 'from', 'to']);
    }
  });

  it('no DetectResult (verdict, per-window rows, or fingerprint) carries a tenant/org field', () => {
    const results = detectAll(fixtureCounts('regressed'), T);
    for (const result of results) {
      expect(JSON.stringify(result)).not.toMatch(TENANT_KEYS);
    }
  });

  it('a StepCounts input itself has no tenant/org key on its transition or window', () => {
    for (const c of fixtureCounts('regressed')) {
      expect(Object.keys(c.transition)).toEqual(['funnelId', 'from', 'to']);
      expect(Object.keys(c.window)).toEqual(['label', 'startUtc', 'endUtc']);
    }
  });
});
