// SLO / error-budget read surface (feature 032, US3). Org-scoped: SLO
// Definitions + each one's latest LIVE `BurnRateResult` from the core-api
// evaluator (apps/core-api/src/slo/slo-evaluator.service.ts). Read-only — no
// SLO management UI in this slice (contracts/slo-error-budget.md's
// Non-goals): definitions are created via curl/tests, per quickstart.md.
//
// Local types rather than importing @landfall/contracts — mirrors every other
// file in this directory (apps/web never imports server-side `@landfall/*`
// packages; see apps/web/src/widgets/types.ts's header for why).
import { fetchJson, fetchResponse, orgPath, parseError } from '@landfall/warroom-ui';

export interface SloDefinition {
  id: string;
  name: string;
  source: string;
  operation: string;
  objectiveBps: number;
  windowDays: number;
}

export interface BurnRateWindowResult {
  window: { label: string; longMs: number; shortMs: number };
  burnMultiple: number | null;
  indeterminate: boolean;
}

export interface BurnRateResult {
  sloId: string;
  evaluatedAt: string;
  remainingBudgetFraction: number | null;
  windows: BurnRateWindowResult[];
  burnMultiple: number | null;
  projectedBreachMs: number | null;
  /** True when the underlying signal read was partial/unavailable this tick
   * (graceful degradation) — the caller should keep showing the last-known
   * result with a "stale" badge, not blank it out. */
  stale: boolean;
  provenance: Array<{ source: string; operation: string; fetchedAt: string }>;
}

export async function listSloDefinitions(slug: string): Promise<SloDefinition[]> {
  return fetchJson<SloDefinition[]>(`${orgPath(slug)}/slo`);
}

/**
 * The evaluator's latest cached result for one SLO, or `null` when it hasn't
 * been evaluated yet (contracts.md's 404 "not yet available" convention —
 * distinct from `stale`, which means it WAS evaluated but this tick's signal
 * read failed).
 */
export async function getBurnRate(slug: string, sloId: string): Promise<BurnRateResult | null> {
  // Through the host transport like every other read (the Edge panel's CSP
  // refuses a bare `fetch`).
  const res = await fetchResponse(`${orgPath(slug)}/slo/${encodeURIComponent(sloId)}/burn-rate`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as BurnRateResult;
}
