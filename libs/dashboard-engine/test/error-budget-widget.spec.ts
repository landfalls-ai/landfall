// error-budget-widget.spec.ts (feature 032, US3) — the `w-error-budget`
// widget-plan entry composes exactly the three `stat` tiles contracts.md's
// mapping table specifies, from a BurnRateResult-shaped input. Pure, no I/O.
import { planErrorBudgetWidgets, W_ERROR_BUDGET_PREFIX, type ErrorBudgetResult } from '../src';

const BASE: ErrorBudgetResult = {
  sloId: 'slo-1',
  remainingBudgetFraction: 0.42,
  burnMultiple: 1.1,
  projectedBreachMs: null,
  stale: false,
};

describe('planErrorBudgetWidgets', () => {
  it('composes exactly three stat widgets, ids prefixed w-error-budget', () => {
    const widgets = planErrorBudgetWidgets('slo-1', 'checkout-availability', BASE);
    expect(widgets).toHaveLength(3);
    for (const w of widgets) {
      expect(w.type).toBe('stat');
      expect(w.widgetId.startsWith(`${W_ERROR_BUDGET_PREFIX}:slo-1:`)).toBe(true);
    }
  });

  it('remaining-budget tile: value = remainingBudgetFraction*100, unit %', () => {
    const [remaining] = planErrorBudgetWidgets('slo-1', 'checkout', BASE);
    expect(remaining.data.value).toBeCloseTo(42);
    expect(remaining.data.unit).toBe('%');
  });

  it('remaining-budget trend is "down" when it decreased vs. the prior render', () => {
    const [decreasing] = planErrorBudgetWidgets('slo-1', 'checkout', BASE, 0.6);
    expect(decreasing.data.trend).toBe('down');

    const [flat] = planErrorBudgetWidgets('slo-1', 'checkout', BASE, 0.42);
    expect(flat.data.trend).toBe('flat');

    const [firstRender] = planErrorBudgetWidgets('slo-1', 'checkout', BASE);
    expect(firstRender.data.trend).toBe('flat');
  });

  it('burn-multiple tile: trend "up" when > 1x, "flat" at/below 1x', () => {
    const [, burnUp] = planErrorBudgetWidgets('slo-1', 'checkout', { ...BASE, burnMultiple: 5 });
    expect(burnUp.data.value).toBe(5);
    expect(burnUp.data.unit).toBe('x');
    expect(burnUp.data.trend).toBe('up');

    const [, burnFlat] = planErrorBudgetWidgets('slo-1', 'checkout', { ...BASE, burnMultiple: 1 });
    expect(burnFlat.data.trend).toBe('flat');
  });

  it('time-to-breach tile: converts ms to hours under 48h, days otherwise', () => {
    const [, , breachHours] = planErrorBudgetWidgets('slo-1', 'checkout', {
      ...BASE,
      projectedBreachMs: 6 * 60 * 60 * 1000, // 6h
    });
    expect(breachHours.data.value).toBe(6);
    expect(breachHours.data.unit).toBe('h');

    const [, , breachDays] = planErrorBudgetWidgets('slo-1', 'checkout', {
      ...BASE,
      projectedBreachMs: 5 * 24 * 60 * 60 * 1000, // 5d
    });
    expect(breachDays.data.value).toBe(5);
    expect(breachDays.data.unit).toBe('d');
  });

  it('time-to-breach tile: value is null (never fabricated), not zero, when not projected to breach', () => {
    const [, , breach] = planErrorBudgetWidgets('slo-1', 'checkout', { ...BASE, projectedBreachMs: null });
    expect(breach.data.value).toBeNull();
    expect(breach.data.unit).toBeUndefined();
  });

  it('indeterminate inputs (null) never get fabricated into a number', () => {
    const widgets = planErrorBudgetWidgets('slo-1', 'checkout', {
      sloId: 'slo-1',
      remainingBudgetFraction: null,
      burnMultiple: null,
      projectedBreachMs: null,
      stale: false,
    });
    expect(widgets[0].data.value).toBeNull(); // remaining
    expect(widgets[1].data.value).toBeNull(); // burn
    expect(widgets[2].data.value).toBeNull(); // breach
  });

  it('propagates stale onto every tile so the widget host can badge them (contracts.md)', () => {
    const widgets = planErrorBudgetWidgets('slo-1', 'checkout', { ...BASE, stale: true });
    expect(widgets.every((w) => w.stale)).toBe(true);
  });
});
