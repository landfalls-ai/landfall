// integrations.service.ts — the Integrations surface (feature 018). Holds the
// provider registry, persists per-tenant config via a durable, RLS-protected
// ConfigStore (feature 041 — PrismaConfigStore, injected via CONFIG_STORE), and
// runs health checks. SECRET VALUES are never returned in listings. Real provider
// adapters call their real API in verify(), ONLY with the user's config — never
// autonomously.
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  healthFreshness,
  IntegrationRegistry,
  MockIntegrationAdapter,
  PagerDutyIntegrationAdapter,
  OpsgenieIntegrationAdapter,
  TelegramIntegrationAdapter,
  TeamsIntegrationAdapter,
  DatadogIntegrationAdapter,
  CoralogixIntegrationAdapter,
  AzureIntegrationAdapter,
  GcpIntegrationAdapter,
  SlackIntegrationAdapter,
  partitionSecrets,
  validateConfig,
  type ConfigStore,
  type IntegrationConfigValues,
} from '@landfall/integrations';
import { PrismaService } from '@landfall/persistence';
import { CONFIG_STORE } from './config-store.token';

/** Per-tenant egress posture derived from the config store (feature 028). Real
 * egress is DEFAULT-OFF: it is only `true` when a tenant admin has configured the
 * provider creds AND explicitly enabled real egress. */
export interface EgressStatus {
  slackConfigured: boolean;
  pagerDutyConfigured: boolean;
  realEgressEnabled: boolean;
}

/** Internal marker entry id that records the per-tenant real-egress enablement.
 * Not a registered provider, so it never appears in any listing/read API. */
const EGRESS_FLAG_ID = 'oncall-egress';

@Injectable()
export class IntegrationsService {
  // Concrete adapter instances kept so feature-028 can call the real operations
  // (readOnCall / sendMessage / ensureIncidentChannel) — the same instances are
  // registered below.
  private readonly slackAdapter = new SlackIntegrationAdapter();
  private readonly pagerDutyAdapter = new PagerDutyIntegrationAdapter();

  private readonly registry = new IntegrationRegistry()
    .register(new MockIntegrationAdapter())
    .register(this.slackAdapter)
    .register(this.pagerDutyAdapter)
    .register(new OpsgenieIntegrationAdapter())
    .register(new TelegramIntegrationAdapter())
    .register(new TeamsIntegrationAdapter())
    .register(new DatadogIntegrationAdapter())
    .register(new CoralogixIntegrationAdapter())
    .register(new AzureIntegrationAdapter())
    .register(new GcpIntegrationAdapter());

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
  ) {}

  /** Resolve strictly: an unknown slug is a 404, never a fabricated pseudo-tenant
   * id (FR-014). The prior `org?.id ?? slug` fallback could not survive contact
   * with a tenant-isolated table (`withTenant` rejects non-UUID tenant ids). */
  private async tenantId(slug: string): Promise<string> {
    const org = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }

  /** Provider listing merged with per-tenant configured status + health freshness (NO secret values).
   *
   * FR-017 (T027): reads `store.list()` and NOTHING else. `list()` is Postgres-only
   * by construction, so this endpoint keeps answering through a total secret-manager
   * outage — an operator can still see what is configured and how healthy it was
   * while credentials are unresolvable. Do not add a `store.get()` here to enrich
   * the response: it would couple a read-only listing to the secrets backend and
   * take the integrations page down with it. */
  async listProviders(slug: string, capability?: string) {
    const tenantId = await this.tenantId(slug);
    const configured = new Map((await this.store.list(tenantId)).map((c) => [c.integrationId, c]));
    const now = Date.now();
    const providers = this.registry.describe(capability as never).map((p) => {
      const c = configured.get(p.id);
      return {
        ...p,
        configured: c?.configured ?? false,
        secretKeys: c?.secretKeys ?? [],
        nonSecrets: c?.nonSecrets ?? {},
        lastHealthCheckAt: c?.lastHealthCheckAt ?? null,
        lastHealthStatus: c?.lastHealthStatus ?? null,
        // 'never' until first checked; 'stale' once a passing check ages out (creds expire).
        healthFreshness: healthFreshness(c?.lastHealthCheckAt ?? null, now).freshness,
      };
    });
    return { providers };
  }

  /** Persist a provider's config: validate → partition secrets → store (secrets never returned). */
  async configure(slug: string, id: string, config: IntegrationConfigValues) {
    const adapter = this.registry.get(id);
    if (!adapter) throw new BadRequestException(`unknown integration "${id}"`);
    const v = validateConfig(adapter.configSchema, config ?? {});
    if (!v.ok) throw new BadRequestException(`missing required: ${v.missing.join(', ')}`);
    const { secrets, nonSecrets } = partitionSecrets(adapter.configSchema, config ?? {});
    const tenantId = await this.tenantId(slug);
    await this.store.save(tenantId, {
      integrationId: id, configured: true, nonSecrets, secretKeys: Object.keys(secrets), secrets, configuredAt: new Date().toISOString(),
    });
    return { integrationId: id, configured: true, secretKeys: Object.keys(secrets) };
  }

  /** Run a provider health check with wizard-supplied config → connected / failed (approve / deny). */
  async healthCheck(slug: string, id: string, config: IntegrationConfigValues) {
    const tenantId = await this.tenantId(slug);
    const result = await this.registry.runHealthCheck(id, config ?? {}, { tenantId });
    // Record the outcome on a configured integration so the dashboard can flag staleness (019d).
    // No-op for an unconfigured provider (a pre-save "Test connection").
    await this.store.recordHealth(tenantId, id, result.status === 'connected' ? 'connected' : 'failed', new Date().toISOString());
    return result;
  }

  // ---- feature 028: egress posture + real provider operations (all server-side;
  // secrets never returned by any read API; real egress is default-OFF) ----

  /**
   * Merge a stored integration's non-secret + secret config into the flat map the
   * adapter operations expect. SERVER-SIDE ONLY — never returned by a controller.
   *
   * FR-015 fail-closed contract (T026 audit). This is the ONE funnel every
   * credential-consuming path goes through — `readOnCall`, `lookupSlackUser`,
   * `ensureSlackChannel` and the comms bridge's `slackConfigResolver` all call
   * it and nothing else reads secrets. It distinguishes exactly two outcomes,
   * and deliberately has no third:
   *
   *   `undefined`  the provider is genuinely NOT configured for this tenant.
   *                Callers translate this into an honest "not configured"
   *                (a simulated channel, a lookup-failed) — never a real
   *                provider call.
   *   throws       the secrets backend is unreachable, or returned a set that
   *                does not carry every key the row says is set. Deliberately
   *                NOT caught here: it must reach the caller as a failure so no
   *                adapter is ever invoked with an empty or partial config.
   *
   * There is intentionally no `catch` and no `?? {}` anywhere on this path — a
   * swallowed error is precisely the fail-OPEN bug FR-015 exists to prevent.
   */
  private async configWithSecrets(tenantId: string, id: string): Promise<IntegrationConfigValues | undefined> {
    const entry = await this.store.get(tenantId, id);
    if (!entry?.configured) return undefined;
    return { ...entry.nonSecrets, ...entry.secrets };
  }

  /** The tenant's egress posture. `realEgressEnabled` is true only when the admin
   * enabled it AND Slack creds exist — default-OFF otherwise (FR-005/SC-004/SC-008).
   *
   * FR-017 (T027): like `listProviders`, this reads `store.list()` only — the
   * `oncall-egress` marker's state is a non-secret, so the posture stays readable
   * during a secrets outage. Note the direction of the failure: an outage cannot
   * turn egress ON (the flag is durable and independent), and any actual send
   * still has to resolve credentials through `configWithSecrets`, which fails
   * closed. */
  async getEgressStatus(slug: string): Promise<EgressStatus> {
    const tenantId = await this.tenantId(slug);
    const list = await this.store.list(tenantId);
    const byId = new Map(list.map((c) => [c.integrationId, c]));
    const slackConfigured = Boolean(byId.get('slack')?.configured);
    const pagerDutyConfigured = Boolean(byId.get('pagerduty')?.configured);
    const flag = Boolean(byId.get(EGRESS_FLAG_ID)?.nonSecrets?.['realEgressEnabled']);
    return { slackConfigured, pagerDutyConfigured, realEgressEnabled: slackConfigured && flag };
  }

  /** Whether real egress should be used for this tenant (creds + explicit enable). */
  async isRealEgress(slug: string): Promise<boolean> {
    return (await this.getEgressStatus(slug)).realEgressEnabled;
  }

  /** Admin-only, audited enable/disable of real egress for a tenant (FR-016). The
   * caller (controller) enforces the admin policy + records the audit event. */
  async setRealEgress(slug: string, enabled: boolean): Promise<EgressStatus> {
    const tenantId = await this.tenantId(slug);
    await this.store.save(tenantId, {
      integrationId: EGRESS_FLAG_ID,
      configured: true,
      nonSecrets: { realEgressEnabled: enabled },
      secretKeys: [],
      secrets: {},
      configuredAt: new Date().toISOString(),
    });
    return this.getEgressStatus(slug);
  }

  /** Resolver used by the comms SlackCommsAdapter: the tenant's Slack config, or
   * undefined when Slack isn't configured (→ the adapter records a failure, never
   * uses another tenant's creds). SERVER-SIDE ONLY. */
  slackConfigResolver(): (tenantId: string) => Promise<IntegrationConfigValues | undefined> {
    return (tenantId: string) => this.configWithSecrets(tenantId, 'slack');
  }

  /** The Slack send port for the comms bridge (the concrete integrations adapter). */
  get slackSendPort() {
    return this.slackAdapter;
  }

  /**
   * READ-ONLY PagerDuty on-call resolution for a tenant. Returns undefined when
   * PagerDuty isn't configured (caller records an honest lookup-failed rather than
   * calling a real API without creds). Throws on a provider/transport error.
   */
  async readOnCall(
    slug: string,
    q: { escalationPolicyIds?: string[]; serviceIds?: string[] },
  ): Promise<{ responders: Array<{ id: string; name: string; email?: string; role: 'primary' | 'secondary' | 'other'; escalationPolicyRef: string }>; outcome: 'resolved' | 'no-oncall' } | undefined> {
    const tenantId = await this.tenantId(slug);
    const config = await this.configWithSecrets(tenantId, 'pagerduty');
    if (!config) return undefined;
    return this.pagerDutyAdapter.readOnCall(config, q, { tenantId });
  }

  /** Match a responder email to a Slack user id (real egress only). undefined when
   * Slack isn't configured; `{unmatched:true}` when no Slack account matches. */
  async lookupSlackUser(slug: string, email: string): Promise<{ userRef?: string; unmatched?: true } | undefined> {
    const tenantId = await this.tenantId(slug);
    const config = await this.configWithSecrets(tenantId, 'slack');
    if (!config) return undefined;
    return this.slackAdapter.lookupUserByEmail(config, email, { tenantId });
  }

  /** Ensure/bind the dedicated Slack incident channel (real egress only). undefined
   * when Slack isn't configured (caller uses a simulated channel ref). */
  async ensureSlackChannel(slug: string, args: { incidentId: string; name?: string }): Promise<{ channelRef: string; created: boolean } | undefined> {
    const tenantId = await this.tenantId(slug);
    const config = await this.configWithSecrets(tenantId, 'slack');
    if (!config) return undefined;
    return this.slackAdapter.ensureIncidentChannel(config, args, { tenantId });
  }
}
