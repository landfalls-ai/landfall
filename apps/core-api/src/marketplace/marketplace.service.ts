// marketplace.service.ts, 20260906-204144-data-source-sdk (US5, T065; research R8,
// data-model §3, contracts/platform-api.md "Marketplace").
//
// A listing is COMPUTED, never stored: every registered adapter with the `telemetry`
// capability (which includes `remote-source` and, under LANDFALL_FAKE_SOURCE=1, `fake`),
// joined with the organization's `source_installs` row and its configured-connection
// count. The stored fact is the install flag alone, and `SourceInstallService` owns it.
// Install and uninstall are audited with `{ sourceId, before, after }` the way the
// governance settings write is (`organizations.service.ts` `setGovernanceSettings`); an
// uninstall while a configured connection exists is refused with the 409 body the web
// client already decodes (`apps/web/src/api/marketplace.ts`).
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '@landfall/observability';
import type { ConfigStore, IntegrationDescriptor } from '@landfall/integrations';
import {
  MARKETPLACE_INSTALLED,
  MARKETPLACE_UNINSTALLED,
  resolveInstalled,
  type InstallResult,
  type MarketplaceListing,
  type SourceKind,
  type UninstallRefused,
} from '@landfall/contracts';
import {
  // epic #275
  AzureMonitorPlugin,
  GcpMonitoringPlugin,
  BuzzPlugin,
  CloudWatchPlugin,
  CoralogixPlugin,
  DatadogPlugin,
  FakeSourcePlugin,
  GithubPlugin,
  GrafanaPlugin,
  // 627-aws-security-signals: the three other AWS-backed plugins, merged into the 'aws'
  // integration row's kinds alongside CloudWatch (plan.md's open decision, resolved).
  GuardDutyPlugin,
  SecurityHubPlugin,
  WafV2Plugin,
  kindsOf,
  LokiPlugin,
  PrometheusPlugin,
  SentryPlugin,
  // 641-cortex-xdr-integration (epic #641): a security-telemetry source with the
  // `telemetry` capability (M2) — marketplace-visible, unlike the original
  // `['security']`-only design.
  CortexXdrPlugin,
  type OperationDescriptor,
} from '@landfall/signals';
import { IntegrationsService } from '../integrations/integrations.service';
import { CONFIG_STORE } from '../integrations/config-store.token';
import { SourceInstallService } from './source-install.service';

/** The one capability a marketplace source has; chat/paging/cloud-only providers are not sources. */
const SOURCE_CAPABILITY = 'telemetry';

/**
 * Which bundled plugin class(es) serve which integration id, for the `kinds` column. Every
 * bundled `operations()` is a static literal with no `this` (`kinds.spec.ts` reads them
 * the same way), so a prototype-only instance answers without a credential. `remote-source`
 * is absent on purpose: its kinds are per connection (captured at verify time), so the
 * listing reports what the protocol can carry rather than what one service declared.
 *
 * An integration id maps to an ARRAY because 627-aws-security-signals makes 'aws' the first
 * integration served by more than one bundled plugin class (CloudWatch/GuardDuty/Security
 * Hub/WAFv2 all share the 'aws' connection) — the marketplace's reported `kinds` for the
 * 'aws' row must reflect the UNION of everything that connection can now answer, not just
 * CloudWatch's own kinds (which happens not to change the visible kind set here, since every
 * new plugin's operations are all `'changes'`, already present via CloudWatch's own
 * `lookupEvents` — but the operation COUNT this column's consumers may eventually surface
 * would otherwise silently undercount).
 */
const PLUGIN_BY_INTEGRATION: Readonly<Record<string, ReadonlyArray<{ prototype: unknown }>>> = {
  aws: [CloudWatchPlugin, GuardDutyPlugin, SecurityHubPlugin, WafV2Plugin],
  datadog: [DatadogPlugin],
  // epic #275: AzureMonitorPlugin/GcpMonitoringPlugin's sourceId differs from the
  // integration id ('azure-monitor'/'gcp-monitoring' vs. 'azure'/'gcp' — research.md R0/S1),
  // so this map (keyed by integration id, like every other row) needs an explicit entry —
  // it is NOT derived from sourceId the way SOURCE_TO_INTEGRATION is.
  azure: [AzureMonitorPlugin],
  gcp: [GcpMonitoringPlugin],
  coralogix: [CoralogixPlugin],
  github: [GithubPlugin],
  sentry: [SentryPlugin],
  prometheus: [PrometheusPlugin],
  loki: [LokiPlugin],
  grafana: [GrafanaPlugin],
  buzz: [BuzzPlugin],
  fake: [FakeSourcePlugin],
  // 641-cortex-xdr-integration (M1, cascades from M2): required now that the adapter
  // declares `telemetry` — an absent entry would make kindsForIntegration('cortex-xdr')
  // return [] for a source the marketplace otherwise lists as installable.
  'cortex-xdr': [CortexXdrPlugin],
};

const REMOTE_SOURCE_ID = 'remote-source';
const REMOTE_SOURCE_KINDS: readonly SourceKind[] = ['metrics', 'logs'];

/** Kinds for one integration id, merged (union, first-seen order) across every bundled plugin
 * class that integration serves; `[]` when no plugin is bundled for it. */
export function kindsForIntegration(id: string): SourceKind[] {
  if (id === REMOTE_SOURCE_ID) return [...REMOTE_SOURCE_KINDS];
  const classes = PLUGIN_BY_INTEGRATION[id];
  if (!classes) return [];
  try {
    const ops = classes.flatMap(
      (cls) => (Object.create(cls.prototype as object) as { operations(): OperationDescriptor[] }).operations(),
    );
    return kindsOf(ops);
  } catch {
    return [];
  }
}

@Injectable()
export class MarketplaceService {
  constructor(
    private readonly integrations: IntegrationsService,
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    private readonly installs: SourceInstallService,
    private readonly audit: AuditService,
  ) {}

  /** Every source the running platform bundles, with this organization's install state. */
  async list(slug: string): Promise<{ listings: MarketplaceListing[] }> {
    const tenantId = await this.integrations.resolveTenantId(slug);
    const [rows, stored] = await Promise.all([this.installs.rowsFor(tenantId), this.store.list(tenantId)]);
    const listings: MarketplaceListing[] = this.sources().map((p) => {
      const row = rows.get(p.id);
      const connectionCount = stored.filter((c) => c.integrationId === p.id && c.configured).length;
      return {
        id: p.id,
        name: p.name,
        kinds: kindsForIntegration(p.id),
        transport: p.id === REMOTE_SOURCE_ID ? 'hosted' : 'bundled',
        ...(p.docsPath ? { docsPath: p.docsPath } : {}),
        installed: resolveInstalled(row),
        connectionCount,
        ...(row ? { changedAt: row.changedAt.toISOString(), changedBy: row.changedBy } : {}),
      };
    });
    return { listings };
  }

  async install(slug: string, sourceId: string, actorId: string): Promise<InstallResult> {
    const tenantId = await this.integrations.resolveTenantId(slug);
    this.assertSource(sourceId);
    await this.write(tenantId, slug, sourceId, true, actorId);
    return { installed: true };
  }

  /** Refused (409, `has-connections`) while a configured connection of the source exists. */
  async uninstall(slug: string, sourceId: string, actorId: string): Promise<InstallResult> {
    const tenantId = await this.integrations.resolveTenantId(slug);
    this.assertSource(sourceId);
    const connectionCount = (await this.store.list(tenantId)).filter((c) => c.integrationId === sourceId && c.configured).length;
    if (connectionCount > 0) {
      const body: UninstallRefused = { reason: 'has-connections', connectionCount };
      throw new ConflictException(body);
    }
    await this.write(tenantId, slug, sourceId, false, actorId);
    return { installed: false };
  }

  /** The registered telemetry adapters: the marketplace's whole catalogue. */
  private sources(): IntegrationDescriptor[] {
    return this.integrations.describeProviders(SOURCE_CAPABILITY);
  }

  private assertSource(sourceId: string): void {
    if (!this.sources().some((p) => p.id === sourceId)) {
      throw new NotFoundException(`No marketplace source "${sourceId}"`);
    }
  }

  /**
   * Upsert the row and, when the state actually changed, record the semantic audit row.
   * A write that changes nothing (installing an installed source) is idempotent and
   * silent, the same rule the governance settings PATCH follows.
   */
  private async write(tenantId: string, slug: string, sourceId: string, installed: boolean, actorId: string): Promise<void> {
    const change = await this.installs.setInstalled(tenantId, sourceId, installed, actorId);
    if (change.before === change.after) return;
    try {
      await this.audit.record({
        tenantId,
        actorType: 'human',
        actorId,
        action: installed ? MARKETPLACE_INSTALLED : MARKETPLACE_UNINSTALLED,
        targetType: 'source',
        targetId: sourceId,
        outcome: 'allowed',
        metadata: { sourceId, before: change.before, after: change.after, organization: slug },
      });
    } catch {
      // Best-effort, like every semantic audit write; the interceptor row exists regardless.
    }
  }
}
