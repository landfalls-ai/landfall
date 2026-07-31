// error-budget-widget.ts — the `w-error-budget` widget-plan entry (feature
// 032, US3). NOT a new WidgetType (contracts/slo-error-budget.md): a defined
// SLO's live burn-rate result is composed into up to three `stat` widgets —
// remaining budget, burn multiple, and time to breach — per the contract's
// mapping table. Pure + framework-free (mirrors widget-plan.ts's header): no
// I/O, only shaping already-computed numbers for rendering.
//
// Duck-typed rather than importing `@landfall/slo`'s `BurnRateResult` — keeps
// this lib dependency-free (its existing convention) and decoupled from the
// evaluator's internal shape; the fields below are exactly
// `BurnRateResultView` (libs/contracts/src/dto/slo.ts)'s numeric surface.

export const W_ERROR_BUDGET_PREFIX = 'w-error-budget';

/** The minimal slice of a `BurnRateResult` this composer needs. */
export interface ErrorBudgetResult {
  sloId: string;
  remainingBudgetFraction: number | null;
  burnMultiple: number | null;
  projectedBreachMs: number | null;
  /** True when this tick's signal read was partial/unavailable (graceful
   * degradation) — the caller should keep showing the LAST successful result
   * with this flag set, not re-plan from a nulled-out one (contracts.md:
   * "the widget host renders the last-known values"). */
  stale: boolean;
}

export interface ErrorBudgetStatWidget {
  widgetId: string;
  type: 'stat';
  title: string;
  /** `value: null` is deliberate (never fabricated, spec FR-005) when the
   * underlying figure is indeterminate — renderers show "—" for a null stat
   * value (mirrors apps/web/src/widgets/bodies.tsx's `StatBody`). */
  data: { value: number | null; unit?: string; trend?: 'up' | 'down' | 'flat' };
  stale: boolean;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Sub-48h shows hours, otherwise days, per contracts.md's "hours/days" display unit. */
function breachDisplay(ms: number | null): { value: number; unit: string } | null {
  if (ms === null) return null;
  if (ms < 2 * DAY_MS) return { value: Math.round(ms / HOUR_MS), unit: 'h' };
  return { value: Math.round((ms / DAY_MS) * 10) / 10, unit: 'd' };
}

/**
 * Compose the `w-error-budget` widget-plan entry: up to three `stat` widgets
 * (remaining budget %, burn multiple, time to breach) for one SLO's latest
 * `BurnRateResult`, per contracts/slo-error-budget.md's mapping table.
 *
 * `previousRemainingBudgetFraction`, when supplied, drives the remaining-
 * budget tile's `trend` ("down" if decreasing vs. the prior render, else
 * "flat" — contracts.md's table); omit it for a first render.
 */
export function planErrorBudgetWidgets(
  sloId: string,
  sloName: string,
  result: ErrorBudgetResult,
  previousRemainingBudgetFraction?: number | null,
): ErrorBudgetStatWidget[] {
  const remainingPct = result.remainingBudgetFraction !== null ? result.remainingBudgetFraction * 100 : null;
  const remainingTrend: 'down' | 'flat' =
    previousRemainingBudgetFraction != null &&
    result.remainingBudgetFraction != null &&
    result.remainingBudgetFraction < previousRemainingBudgetFraction
      ? 'down'
      : 'flat';
  const burnTrend: 'up' | 'flat' = result.burnMultiple !== null && result.burnMultiple > 1 ? 'up' : 'flat';
  const breach = breachDisplay(result.projectedBreachMs);

  return [
    {
      widgetId: `${W_ERROR_BUDGET_PREFIX}:${sloId}:remaining`,
      type: 'stat',
      title: `${sloName} — remaining budget`,
      data: { value: remainingPct, unit: '%', trend: remainingTrend },
      stale: result.stale,
    },
    {
      widgetId: `${W_ERROR_BUDGET_PREFIX}:${sloId}:burn`,
      type: 'stat',
      title: `${sloName} — burn multiple`,
      data: { value: result.burnMultiple, unit: 'x', trend: burnTrend },
      stale: result.stale,
    },
    {
      widgetId: `${W_ERROR_BUDGET_PREFIX}:${sloId}:breach`,
      type: 'stat',
      title: `${sloName} — time to breach`,
      // `—` (omitted value) when not projected to breach / indeterminate.
      data: breach ? { value: breach.value, unit: breach.unit } : { value: null },
      stale: result.stale,
    },
  ];
}
