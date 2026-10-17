// SloPanel — SLOs & error budgets (feature 032, US3). The org dashboard's
// read-only view of each defined SLO's live burn-rate: remaining budget /
// burn multiple / time to breach, per contracts/slo-error-budget.md's widget
// mapping table (not a new widget TYPE — three `stat`-shaped values per SLO).
// A `stale` result (this tick's signal read failed) keeps showing the
// last-known values with a visible "stale" badge — the same graceful-
// degradation convention as the generative canvas's WidgetCard
// (apps/web/src/widgets/WidgetCard.tsx: `stale ? 'stale · last good' : …`).
import React, { useRef } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Badge } from '@landfall/warroom-ui';
import { ORG_READ_STALE_MS } from '../../lib/staleness';
import { getBurnRate, listSloDefinitions, type BurnRateResult, type SloDefinition } from '../../api';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Sub-48h shows hours, otherwise days — per contracts.md's "hours/days" display unit. */
function fmtBreach(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 2 * DAY_MS) return `${Math.round(ms / HOUR_MS)}h`;
  return `${(ms / DAY_MS).toFixed(1)}d`;
}

function fmtPct(v: number | null): string {
  return v === null ? '—' : `${(v * 100).toFixed(2)}%`;
}

function fmtMultiple(v: number | null): string {
  return v === null ? '—' : `${v.toFixed(2)}x`;
}

function SloCard({
  def,
  result,
}: {
  def: SloDefinition;
  result: BurnRateResult | null | undefined;
}): React.ReactElement {
  return (
    <div className="od-breakdown">
      <span className="ds-label" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        {def.name}
        {result?.stale && (
          <Badge tone="warning" small title="Signal read failed this tick — showing the last-known values">
            stale
          </Badge>
        )}
      </span>
      {result === undefined && <div className="od-muted">Loading…</div>}
      {result === null && <div className="od-muted">Not yet evaluated</div>}
      {result && (
        <>
          <div className="od-breakdown-row">
            <span>Remaining budget</span>
            <b>{fmtPct(result.remainingBudgetFraction)}</b>
          </div>
          <div className="od-breakdown-row">
            <span>Burn multiple</span>
            <b className={result.burnMultiple !== null && result.burnMultiple > 1 ? 'od-stat-value--warn' : undefined}>
              {fmtMultiple(result.burnMultiple)}
            </b>
          </div>
          <div className="od-breakdown-row">
            <span>Time to breach</span>
            <b>{fmtBreach(result.projectedBreachMs)}</b>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * SLOs & error budgets: every SLO defined for the org, each with its latest
 * live burn-rate. Polled at a light cadence — the evaluator itself only ticks
 * every 5 minutes (slo-evaluator.service.ts), this just needs to notice the
 * next tick, not drive it. Renders nothing when the org has no SLOs defined
 * (definitions are curl/test-created in this slice — no creation UI yet).
 */
export function SloPanel({ slug }: { slug: string }): React.ReactElement | null {
  const defsQuery = useQuery({
    queryKey: ['slo-definitions', slug],
    queryFn: () => listSloDefinitions(slug),
    staleTime: ORG_READ_STALE_MS,
  });
  const defs = defsQuery.data ?? [];

  const burnRateQueries = useQueries({
    queries: defs.map((d) => ({
      queryKey: ['slo-burn-rate', slug, d.id],
      queryFn: () => getBurnRate(slug, d.id),
      refetchInterval: 30000,
      refetchIntervalInBackground: true,
    })),
  });

  // contracts.md: "the widget host renders the last-known values" while
  // `stale`, rather than blanking the tiles out — mirrors the generative
  // canvas's WidgetCard, which shows the prior render + a "stale" badge
  // instead of swapping in a freshly-nulled-out result.
  const lastGood = useRef<Map<string, BurnRateResult>>(new Map());

  if (defs.length === 0) return null;

  return (
    <div style={{ marginTop: 16 }}>
      <span className="ds-label" style={{ display: 'block', marginBottom: 8 }}>
        SLOs &amp; error budgets
      </span>
      <div className="od-cards">
        {defs.map((d, i) => {
          const fetched = burnRateQueries[i]?.data;
          let display = fetched;
          if (fetched && !fetched.stale) {
            lastGood.current.set(d.id, fetched);
          } else if (fetched?.stale) {
            const good = lastGood.current.get(d.id);
            if (good) display = { ...good, stale: true, evaluatedAt: fetched.evaluatedAt };
          }
          return <SloCard key={d.id} def={d} result={display} />;
        })}
      </div>
    </div>
  );
}
