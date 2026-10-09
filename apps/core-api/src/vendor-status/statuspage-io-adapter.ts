// statuspage-io-adapter.ts — specs/20260825-vendor-status-watch (research.md R4/R6/R9).
//
// One adapter for all four v1 vendors — they share the identical, public, unauthenticated
// Atlassian Statuspage.io JSON schema (`{baseUrl}/api/v2/incidents.json`). `fetch()` directly, no
// client library — the codebase's own convention for this shape of external read (R6/R10).
//
// A 20s per-provider timeout (N5) keeps a slow/hanging feed from delaying the next 5-minute
// cycle; FR-021's per-provider isolation is the CALLER's responsibility (`VendorStatusPollJob`
// wraps each provider's own call in its own try/catch) — this adapter just fails honestly.
import type { VendorStatusProvider } from '@landfall/contracts';
import { VENDOR_STATUS_PROVIDER_CONFIG } from '@landfall/contracts';

export const STATUSPAGE_IO_FETCH_TIMEOUT_MS = 20_000;

/** One incident as Statuspage.io's `incidents.json` reports it — the fields this feature reads. */
export interface StatuspageIoIncident {
  id: string;
  name: string;
  status: 'investigating' | 'identified' | 'monitoring' | 'resolved' | string;
  impact: 'critical' | 'major' | 'minor' | 'none' | string;
  shortlink: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  components?: Array<{ id: string; name: string; status: string }>;
}

interface StatuspageIoIncidentsResponse {
  incidents: StatuspageIoIncident[];
}

export interface FetchedVendorAdvisory {
  provider: VendorStatusProvider;
  providerAdvisoryId: string;
  title: string;
  impact: string;
  providerStatus: string;
  affectedComponents: Array<{ id: string; name: string; status: string }>;
  url: string;
  publishedAt: string;
  providerUpdatedAt: string;
  resolvedAt: string | null;
  rawPayload: Record<string, unknown>;
}

export class StatuspageIoAdapter {
  constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

  /** Every incident (open or resolved) Statuspage.io currently reports for `provider`. Throws on
   * a transport failure, a non-2xx response, or a malformed body — the caller (the poll job)
   * catches this per-provider (FR-021) and records it against `vendor_provider_health`. */
  async fetchIncidents(provider: VendorStatusProvider): Promise<FetchedVendorAdvisory[]> {
    const config = VENDOR_STATUS_PROVIDER_CONFIG[provider];
    const url = `${config.statuspageBaseUrl}/api/v2/incidents.json`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), STATUSPAGE_IO_FETCH_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(url, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`Statuspage.io ${provider}: HTTP ${response.status}`);
      }
      const body = (await response.json()) as StatuspageIoIncidentsResponse;
      if (!Array.isArray(body.incidents)) {
        throw new Error(`Statuspage.io ${provider}: malformed response, no incidents[] array`);
      }
      return body.incidents.map((incident) => this.toAdvisory(provider, incident));
    } finally {
      clearTimeout(timeout);
    }
  }

  private toAdvisory(provider: VendorStatusProvider, incident: StatuspageIoIncident): FetchedVendorAdvisory {
    return {
      provider,
      providerAdvisoryId: incident.id,
      title: incident.name,
      impact: incident.impact,
      providerStatus: incident.status,
      affectedComponents: (incident.components ?? []).map((c) => ({ id: c.id, name: c.name, status: c.status })),
      url: incident.shortlink,
      publishedAt: incident.created_at,
      providerUpdatedAt: incident.updated_at,
      resolvedAt: incident.resolved_at,
      rawPayload: incident as unknown as Record<string, unknown>,
    };
  }
}
