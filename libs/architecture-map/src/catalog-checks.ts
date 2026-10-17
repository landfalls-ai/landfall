// catalog-checks.ts — sanity checks on the business-process catalog that need no incident
// (specs/20261017-business-impact-v2 slice 4; research-competitors.md M3 and recommendation 6).
//
// Pure and deterministic. A catalog is only as useful as it is complete: a process with no link never
// appears in an incident, one with no owner leaves nobody to tell, and a recovery target out of step with
// its tier means one of the two is wrong. These are suggestions for an administrator; nothing is changed.
//
// Tier bands follow ServiceNow BCM's documented example of recovery tiers (mission critical up to 8 hours,
// business critical up to 72 hours, essential up to two weeks, non-essential up to a month). Only the UPPER
// bound is checked: a tier-4 process that must be back in 30 minutes is unusual but not contradictory.
import type { ProcessProfile } from './types';

export type CatalogFinding = 'no-links' | 'no-owner' | 'no-recovery-target' | 'unconfirmed-links' | 'tier-target-mismatch';

/** The longest recovery target, in minutes, that still fits each tier. */
export const TIER_MAX_RTO_MINUTES: Readonly<Record<1 | 2 | 3 | 4, number>> = {
  1: 8 * 60,
  2: 72 * 60,
  3: 14 * 24 * 60,
  4: 30 * 24 * 60,
};

export interface CatalogCheckInput {
  profile: ProcessProfile;
  links: readonly { confidence: string }[];
}

/** Findings for one process, in a fixed order. */
export function catalogFindings(p: CatalogCheckInput): CatalogFinding[] {
  const out: CatalogFinding[] = [];
  if (p.links.length === 0) out.push('no-links');
  if (p.links.some((l) => l.confidence !== 'established')) out.push('unconfirmed-links');
  if (!p.profile.owner) out.push('no-owner');
  if (p.profile.rtoMinutes === null) out.push('no-recovery-target');
  const tier = p.profile.criticalityTier;
  if (tier !== null && p.profile.rtoMinutes !== null && (tier === 1 || tier === 2 || tier === 3 || tier === 4) && p.profile.rtoMinutes > TIER_MAX_RTO_MINUTES[tier]) {
    out.push('tier-target-mismatch');
  }
  return out;
}
