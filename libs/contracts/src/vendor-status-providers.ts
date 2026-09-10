// vendor-status-providers.ts — specs/20260825-vendor-status-watch, data-model.md §0.
//
// The closed, code-level vocabulary of third-party status feeds v1 watches. Mirrors
// `TRIGGER_PROVIDER_IDS`'s shape (trigger-sources.ts): a fixed array plus a config map keyed by
// the same array, checked against each other by a registry test so neither can drift.
//
// v1 scope is deliberately narrow (research.md R4): all four are hosted on the Atlassian
// Statuspage.io common JSON schema (`https://<page>.statuspage.io/api/v2/{summary,incidents}.json`),
// so one adapter (`StatuspageIoAdapter`) covers all four. AWS's own status page is NOT on this
// schema and is excluded from v1 for that reason — adding a fifth Statuspage.io-hosted vendor
// later is a one-entry change here, never new adapter code.

export const VENDOR_STATUS_PROVIDERS = ['cloudflare', 'datadog', 'github', 'stripe'] as const;

export type VendorStatusProvider = (typeof VENDOR_STATUS_PROVIDERS)[number];

export interface VendorStatusProviderConfig {
  /** Human-readable name for the UI ("Cloudflare"). */
  displayName: string;
  /** The vendor's own Statuspage.io page base URL, no trailing slash. */
  statuspageBaseUrl: string;
  /**
   * Aliases matched case-insensitively (substring/token) against a candidate
   * `external_dependency` element's `elementKey`/`title`/`summary` (research.md R8). Deliberately
   * includes both the vendor's own name and common ways an org names the dependency in their map
   * (e.g. "cdn" for Cloudflare).
   */
  aliases: string[];
}

export const VENDOR_STATUS_PROVIDER_CONFIG: Record<VendorStatusProvider, VendorStatusProviderConfig> = {
  cloudflare: {
    displayName: 'Cloudflare',
    statuspageBaseUrl: 'https://www.cloudflarestatus.com',
    aliases: ['cloudflare', 'cdn', 'cloudflare cdn', 'cloudflare dns', 'cloudflare workers'],
  },
  datadog: {
    displayName: 'Datadog',
    statuspageBaseUrl: 'https://status.datadoghq.com',
    aliases: ['datadog', 'dd agent', 'datadog agent'],
  },
  github: {
    displayName: 'GitHub',
    statuspageBaseUrl: 'https://www.githubstatus.com',
    aliases: ['github', 'github actions', 'github api', 'github packages'],
  },
  stripe: {
    displayName: 'Stripe',
    statuspageBaseUrl: 'https://status.stripe.com',
    aliases: ['stripe', 'stripe api', 'stripe payments', 'stripe webhooks'],
  },
};

/** Type guard: is this string a registered vendor-status provider id? */
export function isVendorStatusProvider(value: string): value is VendorStatusProvider {
  return (VENDOR_STATUS_PROVIDERS as readonly string[]).includes(value);
}
