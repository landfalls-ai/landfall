// marketplace.spec.ts — 20260906-204144-data-source-sdk, US5 (T064).
//
// The one rule that fails silently if it drifts: a missing `source_installs`
// row means INSTALLED. A reader that treated absence as "off" would hide every
// source from every organization that never opened the marketplace.
import {
  InstallResultSchema,
  MARKETPLACE_INSTALLED,
  MARKETPLACE_UNINSTALLED,
  MarketplaceListingSchema,
  MarketplaceListingsResponseSchema,
  UninstallRefusedSchema,
  resolveInstalled,
} from '../src';

describe('resolveInstalled (R8: no row means installed)', () => {
  it('treats a missing row as installed', () => {
    expect(resolveInstalled(null)).toBe(true);
    expect(resolveInstalled(undefined)).toBe(true);
  });

  it('reads the row when one exists', () => {
    expect(resolveInstalled({ installed: false })).toBe(false);
    expect(resolveInstalled({ installed: true })).toBe(true);
  });
});

describe('MarketplaceListingSchema', () => {
  const listing = {
    id: 'datadog',
    name: 'Datadog',
    kinds: ['metrics', 'logs'],
    transport: 'bundled',
    docsPath: 'integrations/datadog',
    installed: true,
    connectionCount: 2,
  };

  it('accepts a bundled listing with the optional fields absent', () => {
    expect(MarketplaceListingSchema.safeParse(listing).success).toBe(true);
    expect(MarketplaceListingsResponseSchema.safeParse({ listings: [listing] }).success).toBe(true);
  });

  it('refuses an unknown kind or transport, and a negative connection count', () => {
    expect(MarketplaceListingSchema.safeParse({ ...listing, kinds: ['traces'] }).success).toBe(false);
    expect(MarketplaceListingSchema.safeParse({ ...listing, transport: 'sidecar' }).success).toBe(false);
    expect(MarketplaceListingSchema.safeParse({ ...listing, connectionCount: -1 }).success).toBe(false);
  });

  it('carries who changed it and when, once an admin has', () => {
    const r = MarketplaceListingSchema.safeParse({
      ...listing,
      installed: false,
      changedAt: '2026-09-06T10:00:00Z',
      changedBy: 'user-sub',
    });
    expect(r.success).toBe(true);
  });
});

describe('install and uninstall results', () => {
  it('a success body is the resulting install flag', () => {
    expect(InstallResultSchema.safeParse({ installed: true }).success).toBe(true);
    expect(InstallResultSchema.safeParse({}).success).toBe(false);
  });

  it('a refusal names the reason and a positive connection count', () => {
    expect(UninstallRefusedSchema.safeParse({ reason: 'has-connections', connectionCount: 1 }).success).toBe(true);
    expect(UninstallRefusedSchema.safeParse({ reason: 'has-connections', connectionCount: 0 }).success).toBe(false);
    expect(UninstallRefusedSchema.safeParse({ reason: 'other', connectionCount: 1 }).success).toBe(false);
  });

  it('the audit action names are the documented dotted strings', () => {
    expect(MARKETPLACE_INSTALLED).toBe('marketplace.source.installed');
    expect(MARKETPLACE_UNINSTALLED).toBe('marketplace.source.uninstalled');
  });
});
