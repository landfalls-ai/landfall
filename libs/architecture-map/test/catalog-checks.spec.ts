// specs/20261017-business-impact-v2 slice 4: catalog sanity checks.
import { TIER_MAX_RTO_MINUTES, catalogFindings } from '../src/catalog-checks';

const profile = (over: Partial<Parameters<typeof catalogFindings>[0]['profile']> = {}) => ({ owner: 'Payments', criticalityTier: 1, rtoMinutes: 30, workaround: null, affectedWho: null, ...over });
const linked = [{ confidence: 'established' }];

describe('catalogFindings', () => {
  it('is empty for a complete, consistent process', () => {
    expect(catalogFindings({ profile: profile(), links: linked })).toEqual([]);
  });
  it('flags what makes a process useless in an incident, in a fixed order', () => {
    expect(catalogFindings({ profile: profile({ owner: null, rtoMinutes: null }), links: [] })).toEqual(['no-links', 'no-owner', 'no-recovery-target']);
    expect(catalogFindings({ profile: profile(), links: [{ confidence: 'unconfirmed' }] })).toEqual(['unconfirmed-links']);
  });
  it('checks the recovery target against the tier upper bound only', () => {
    expect(TIER_MAX_RTO_MINUTES[1]).toBe(480);
    expect(catalogFindings({ profile: profile({ criticalityTier: 1, rtoMinutes: 480 }), links: linked })).toEqual([]);
    expect(catalogFindings({ profile: profile({ criticalityTier: 1, rtoMinutes: 1440 }), links: linked })).toEqual(['tier-target-mismatch']);
    expect(catalogFindings({ profile: profile({ criticalityTier: 4, rtoMinutes: 30 }), links: linked })).toEqual([]);
    expect(catalogFindings({ profile: profile({ criticalityTier: null, rtoMinutes: 99999 }), links: linked })).toEqual([]);
  });
});
