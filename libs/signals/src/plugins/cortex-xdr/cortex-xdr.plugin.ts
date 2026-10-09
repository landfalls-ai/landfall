// Cortex XDR read-only source plugin (641-cortex-xdr-integration, epic #641,
// issue #648). Backs three operations with plain `fetch` against Cortex
// XDR's public REST API (research.md Decision 1/3/5) — matches every other
// bearer/key-header two-endpoint plugin in this repo (Sentry/Coralogix), not
// Datadog's vendor-SDK precedent, for the same reason `sentry.plugin.ts`'s
// own header comment gives (no maintained Node SDK worth adopting for a
// 3-operation REST surface).
//
// `listAlerts`/`listIncidents` return summary rows; `getIncidentExtraData` is
// the analogous full-detail call (hosts, users, network/file artifacts) —
// the direct counterpart of GuardDuty's `getFindings` (research.md Decision
// 5). All three declare `kind: 'changes'` (S2 — discrete, addressable
// records with identity and mutable status, matching the GuardDuty/Security
// Hub/WAFv2 precedent, not a log stream).
//
// RAW passthrough: every operation returns Cortex XDR's own JSON response
// verbatim as `RawResult.raw` — no normalization into a common shape
// (constitution's "raw telemetry on the wire" platform constraint, FR-015).
// Only POSTs to Cortex XDR's own READ endpoints appear in dispatch() —
// structurally read-only; no response-action/endpoint/script-execution call
// is possible through this plugin (FR-016).

import type { OperationDescriptor, RawResult, TenantContext } from '../../model/raw';
import { registerWindows, type WindowSpec } from '../../model/window';
import { rawResult, type SourcePlugin } from '../plugin';

/** API base (the tenant's full origin, already resolved by the caller) + the
 * stored, already-verified API key pair. */
export interface CortexXdrPluginConfig {
  apiBase: string;
  apiKey: string;
  apiKeyId: string;
}

interface CortexXdrFilter {
  field: string;
  operator: string;
  value: unknown;
}

/** Builds the `request_data.filters` array from the plugin's own flat filter
 * params (severity/status/time-window) — this translation is internal to
 * dispatch(); the operation's own `params` contract is flat values, matching
 * how `guardduty.plugin.ts`'s `dispatch()` builds each AWS SDK command's
 * input from flat `params` (data-model.md's "plugin operation surface"). */
function buildFilters(params: Record<string, unknown>): CortexXdrFilter[] {
  const filters: CortexXdrFilter[] = [];

  const severity = params['severity'];
  if (typeof severity === 'string' && severity.length > 0) {
    filters.push({ field: 'severity', operator: 'in', value: [severity] });
  } else if (Array.isArray(severity) && severity.length > 0) {
    filters.push({ field: 'severity', operator: 'in', value: severity });
  }

  const status = params['status'];
  if (typeof status === 'string' && status.length > 0) {
    filters.push({ field: 'status', operator: 'in', value: [status] });
  } else if (Array.isArray(status) && status.length > 0) {
    filters.push({ field: 'status', operator: 'in', value: status });
  }

  const from = params['from'];
  if (typeof from === 'string' && from.length > 0) {
    const ms = Date.parse(from);
    if (!Number.isNaN(ms)) filters.push({ field: 'creation_time', operator: 'gte', value: ms });
  }

  const to = params['to'];
  if (typeof to === 'string' && to.length > 0) {
    const ms = Date.parse(to);
    if (!Number.isNaN(ms)) filters.push({ field: 'creation_time', operator: 'lte', value: ms });
  }

  return filters;
}

function paginationParams(params: Record<string, unknown>): { search_from: number; search_to: number } {
  const from = typeof params['search_from'] === 'number' ? (params['search_from'] as number) : 0;
  const to = typeof params['search_to'] === 'number' ? (params['search_to'] as number) : from + 100;
  return { search_from: from, search_to: to };
}

const LIST_PARAMS = {
  severity: 'optional: informational|low|medium|high|critical, or an array of these',
  status: 'optional Cortex XDR alert/incident status filter, or an array of these',
  from: 'optional ISO-8601 start (mapped to a creation_time gte filter)',
  to: 'optional ISO-8601 end (mapped to a creation_time lte filter)',
  search_from: 'optional pagination offset (default 0)',
  search_to: 'optional pagination bound (default search_from + 100)',
};

/**
 * Read-only plugin for the `cortex-xdr` source. OWNS the credentialed
 * `apiKey`/`apiKeyId`; never exposed to callers. Operations return Cortex
 * XDR's response verbatim.
 */
export class CortexXdrPlugin implements SourcePlugin {
  readonly source = 'cortex-xdr';

  /** 641-cortex-xdr-integration (S2/M1): per-operation time-range vocabulary
   * for listAlerts/listIncidents (both take a `creation_time` window), static
   * and registered at module load so `windowDescriptorFor` needs no
   * instance. `getIncidentExtraData` deliberately has none — it takes an
   * `incident_id`, not a time window. */
  static readonly WINDOWS: Record<string, WindowSpec> = {
    listAlerts: { start: 'from', end: 'to', format: 'iso' },
    listIncidents: { start: 'from', end: 'to', format: 'iso' },
  };

  constructor(
    private readonly config: CortexXdrPluginConfig,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {}

  operations(): OperationDescriptor[] {
    return [
      {
        operation: 'listAlerts',
        kind: 'changes',
        window: CortexXdrPlugin.WINDOWS['listAlerts'],
        description: 'Cortex XDR alerts/get_alerts — list alerts (raw Cortex XDR response), filterable by severity/status/time window.',
        params: LIST_PARAMS,
      },
      {
        operation: 'listIncidents',
        kind: 'changes',
        window: CortexXdrPlugin.WINDOWS['listIncidents'],
        description: 'Cortex XDR incidents/get_incidents — list incidents (raw Cortex XDR response), filterable by severity/status/time window.',
        params: LIST_PARAMS,
      },
      {
        operation: 'getIncidentExtraData',
        kind: 'changes',
        description:
          'Cortex XDR incidents/get_incident_extra_data — full incident detail: hosts, users, network/file artifacts, alerts (raw Cortex XDR response).',
        params: {
          incident_id: 'required',
          alerts_limit: 'optional cap on nested alert detail',
        },
      },
    ];
  }

  async invoke(operation: string, params: Record<string, unknown>, _ctx: TenantContext): Promise<RawResult> {
    const raw = await this.dispatch(operation, params);
    return rawResult(this.source, operation, params, raw);
  }

  private async dispatch(operation: string, params: Record<string, unknown>): Promise<unknown> {
    switch (operation) {
      case 'listAlerts':
        return this.listAlerts(params);
      case 'listIncidents':
        return this.listIncidents(params);
      case 'getIncidentExtraData':
        return this.getIncidentExtraData(params);
      default:
        throw new Error(`Unknown cortex-xdr operation: ${operation}`);
    }
  }

  private async listAlerts(params: Record<string, unknown>): Promise<unknown> {
    const body = { request_data: { filters: buildFilters(params), ...paginationParams(params) } };
    return this.cortexXdrFetch('/public_api/v1/alerts/get_alerts/', body);
  }

  private async listIncidents(params: Record<string, unknown>): Promise<unknown> {
    const body = { request_data: { filters: buildFilters(params), ...paginationParams(params) } };
    return this.cortexXdrFetch('/public_api/v1/incidents/get_incidents/', body);
  }

  private async getIncidentExtraData(params: Record<string, unknown>): Promise<unknown> {
    const incidentId = params['incident_id'];
    if (incidentId == null || incidentId === '') {
      throw new Error('cortex-xdr getIncidentExtraData: incident_id is required');
    }
    const alertsLimit = params['alerts_limit'];
    const body = {
      request_data: {
        incident_id: incidentId,
        ...(typeof alertsLimit === 'number' ? { alerts_limit: alertsLimit } : {}),
      },
    };
    return this.cortexXdrFetch('/public_api/v1/incidents/get_incident_extra_data/', body);
  }

  private async cortexXdrFetch(path: string, body: unknown): Promise<unknown> {
    const r = await this.fetchImpl(`${this.config.apiBase}${path}`, {
      method: 'POST',
      headers: {
        Authorization: this.config.apiKey,
        'x-xdr-auth-id': this.config.apiKeyId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      throw new Error(`Cortex XDR HTTP ${r.status} for ${path}`);
    }
    return r.json();
  }
}

registerWindows('cortex-xdr', CortexXdrPlugin.WINDOWS);
