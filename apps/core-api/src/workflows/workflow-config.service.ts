// workflow-config.service.ts — feature 20260818 (incident-lifecycle-workflows).
// Read/write Organization.workflowConfig — tenant CONFIGURATION, not
// incident-timeline truth (same precedent as ssoConfig/admissionPolicy).
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService, orgByTenantId, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { IntegrationsService } from '../integrations/integrations.service';
import { SignalsService } from '../signals/signals.service';
import { INTEGRATION_TO_SOURCE } from '../signals/tenant-credential-resolver';
import type { LifecycleStage, WorkflowConfig } from './workflow-config.types';

const EMPTY_CONFIG: WorkflowConfig = { stages: {} };

@Injectable()
export class WorkflowConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly signals: SignalsService,
  ) {}

  /** Never 404s — an org with no saved config gets the empty shape, so the
   * settings UI always has something to render on first visit. */
  async get(slug: string): Promise<WorkflowConfig> {
    const tenantId = await this.requireTenantId(slug);
    const org = await orgByTenantId(this.prisma, tenantId, { workflowConfig: true });
    return (org?.workflowConfig as WorkflowConfig | null) ?? EMPTY_CONFIG;
  }

  /** Full-replace save (not a PATCH — matches useIntegrations.ts's save()
   * shape). Validates integrationId/operation before persisting; a step's
   * actionType is accepted as configured but never validated as "real"
   * against any capability, since none of today's adapters can distinguish a
   * genuine ticketing type from any other string (data-model.md's corrected
   * M5 finding) — that honesty lives in the response's `unavailable` flags,
   * not a save-time rejection. */
  async put(slug: string, config: WorkflowConfig): Promise<WorkflowConfig> {
    const tenantId = await this.requireTenantId(slug);
    await this.validate(slug, tenantId, config);
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.update({ where: { id: tenantId }, data: { workflowConfig: config as never } }),
    );
    return config;
  }

  /** The target integration's live operations, for the settings UI's query-step
   * operation picker (senior review M6) — sourced from the plugin registry
   * itself, never a hardcoded list this feature invents. `null` when the
   * integration isn't agent-readable today (research.md R5). */
  async operationsFor(slug: string, integrationId: string): Promise<{ operation: string; description: string }[] | null> {
    const tenantId = await this.requireTenantId(slug);
    const source = INTEGRATION_TO_SOURCE[integrationId] ?? integrationId;
    const plugins = await this.signals.listPlugins(tenantId);
    const plugin = plugins.find((p) => p.source === source);
    if (!plugin) return null;
    return plugin.operations.map((o) => ({ operation: o.operation, description: o.description }));
  }

  private async requireTenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new BadRequestException(`unknown organization "${slug}"`);
    return tenantId;
  }

  private async validate(slug: string, tenantId: string, config: WorkflowConfig): Promise<void> {
    const { providers } = await this.integrations.listProviders(slug);
    const knownIds = new Set(providers.map((p) => p.id));
    const plugins = await this.signals.listPlugins(tenantId);
    const operationsBySource = new Map(plugins.map((p) => [p.source, new Set(p.operations.map((o) => o.operation))]));

    for (const [stage, stageConfig] of Object.entries(config.stages) as [LifecycleStage, WorkflowConfig['stages'][LifecycleStage]][]) {
      if (!stageConfig) continue;
      for (const step of stageConfig.querySteps) {
        if (!knownIds.has(step.integrationId)) {
          throw new BadRequestException(`unknown integration "${step.integrationId}" in ${stage} query step`);
        }
        const source = INTEGRATION_TO_SOURCE[step.integrationId] ?? step.integrationId;
        const ops = operationsBySource.get(source);
        if (ops && !ops.has(step.operation)) {
          throw new BadRequestException(
            `"${step.operation}" is not an operation ${step.integrationId} supports in ${stage}`,
          );
        }
        // A step against an integration with NO registered plugin at all is
        // accepted (not rejected) — it's a legitimate "configured, currently
        // unavailable" state (FR-010), not a validation error; the settings
        // UI and the runner both handle it as unavailable, not invalid.
      }
      for (const step of stageConfig.actionSteps) {
        if (!knownIds.has(step.integrationId)) {
          throw new BadRequestException(`unknown integration "${step.integrationId}" in ${stage} action step`);
        }
      }
    }
  }
}
