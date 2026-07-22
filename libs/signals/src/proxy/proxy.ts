// Credential-proxy skeleton (feature 002, T008).
//
// The credential-proxy is the seam between callers (and, later, feature 003's
// sandboxed dashboard code) and the telemetry sources. It OWNS the source
// clients — their credentials are resolved from config/the secret store here —
// and exposes query-only methods. Callers pass a normalized query + tenant
// context and never hold source credentials (FR-008). Strictly read-only.
//
// This is the skeleton: the adapter wiring and concrete source clients land in
// US2. The read methods therefore throw NotImplemented for now, but the public
// surface (query-only, tenant-scoped) is fixed.

import { Injectable, NotImplementedException } from '@nestjs/common';
import type {
  ChangeQuery,
  LogQuery,
  MetricQuery,
} from '../model/query';
import type {
  ChangeResult,
  LogResult,
  MetricResult,
} from '../model/result';
import { AdapterRegistry } from '../adapters/adapter';

/** The minimal tenant/caller context every proxied read is scoped to + audited under. */
export interface TenantContext {
  tenantId: string;
  actorId: string;
}

/**
 * Source credentials the proxy resolves from config (never exposed to callers).
 * Populated from `@situ/config` at composition time in US2.
 */
export interface SignalsProxyConfig {
  aws: {
    endpoint: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
  };
  datadog: {
    apiBase: string;
    apiKey: string;
    appKey: string;
  };
}

/**
 * Query-only façade over the registered source adapters. Owns the adapter
 * registry (and, in US2, the credentialed source clients). Every method is
 * read-only and tenant-scoped via {@link TenantContext}.
 */
@Injectable()
export class SignalsProxy {
  constructor(
    private readonly registry: AdapterRegistry = new AdapterRegistry(),
  ) {}

  /** The adapter registry the proxy resolves queries against. */
  get adapters(): AdapterRegistry {
    return this.registry;
  }

  /** Read a normalized metric time-series for an entity + window. */
  async getMetric(
    _query: MetricQuery,
    _ctx: TenantContext,
  ): Promise<MetricResult> {
    // TODO(US2): resolve the source adapter from the registry and delegate.
    throw new NotImplementedException('SignalsProxy.getMetric — pending US2');
  }

  /** Search normalized logs for an entity + window. */
  async getLogs(_query: LogQuery, _ctx: TenantContext): Promise<LogResult> {
    // TODO(US2): resolve the source adapter from the registry and delegate.
    throw new NotImplementedException('SignalsProxy.getLogs — pending US2');
  }

  /** Fetch recent correlated changes (deploys/config/infra). */
  async getChanges(
    _query: ChangeQuery,
    _ctx: TenantContext,
  ): Promise<ChangeResult> {
    // TODO(US2): resolve the source adapter from the registry and delegate.
    throw new NotImplementedException('SignalsProxy.getChanges — pending US2');
  }
}
