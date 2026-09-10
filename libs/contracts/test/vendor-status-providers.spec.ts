import {
  VENDOR_STATUS_PROVIDERS,
  VENDOR_STATUS_PROVIDER_CONFIG,
  isVendorStatusProvider,
} from '../src/vendor-status-providers';

describe('VENDOR_STATUS_PROVIDERS registry', () => {
  it('has exactly the v1 vendor list (research.md R4)', () => {
    expect([...VENDOR_STATUS_PROVIDERS]).toEqual(['cloudflare', 'datadog', 'github', 'stripe']);
  });

  it('every provider has a config entry, and vice versa (closed-vocabulary consistency)', () => {
    const providerSet = new Set<string>(VENDOR_STATUS_PROVIDERS);
    const configKeys = Object.keys(VENDOR_STATUS_PROVIDER_CONFIG);
    expect(new Set(configKeys)).toEqual(providerSet);
    for (const provider of VENDOR_STATUS_PROVIDERS) {
      const config = VENDOR_STATUS_PROVIDER_CONFIG[provider];
      expect(config).toBeDefined();
      expect(config.displayName.length).toBeGreaterThan(0);
      expect(config.statuspageBaseUrl).toMatch(/^https:\/\//);
      expect(config.statuspageBaseUrl.endsWith('/')).toBe(false);
      expect(config.aliases.length).toBeGreaterThan(0);
    }
  });

  it('isVendorStatusProvider recognizes registered ids only', () => {
    expect(isVendorStatusProvider('cloudflare')).toBe(true);
    expect(isVendorStatusProvider('aws')).toBe(false);
    expect(isVendorStatusProvider('')).toBe(false);
  });
});
