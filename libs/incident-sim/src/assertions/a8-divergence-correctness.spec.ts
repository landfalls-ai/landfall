import { assertDivergenceCorrectness } from './a8-divergence-correctness';
import { incident27RedRun } from './fixtures';

describe('A8 — divergence correctness (FR-015) — STUB per T013, real logic lands in T041/US4', () => {
  it('always reports pass, with a non-null shortfall marking it as a placeholder (not a real verdict)', () => {
    const result = assertDivergenceCorrectness(incident27RedRun());
    expect(result.id).toBe('A8');
    expect(result.verdict).toBe('pass');
    expect(result.shortfall).not.toBeNull();
    expect(result.shortfall).toContain('no divergence detector yet');
  });
});
