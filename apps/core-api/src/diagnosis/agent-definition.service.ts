// agent-definition.service.ts — feature 20260819 (Org-Editable Agent
// Definitions, "Beacon"). Read/write Organization.agentInstructions —
// tenant CONFIGURATION, not incident-timeline truth, same precedent as
// onCallHandoffWarningMinutes. Publishes the Diagnosis Agent's real default
// text (BASE_INSTRUCTIONS/HARD_RULES, from libs/diagnosis-agent via
// loadDiagnosisEngine()) verbatim — never re-typed here (FR-001).
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService, orgByTenantId, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { SetAgentInstructionsSchema } from '@landfall/contracts';
import { loadDiagnosisEngine } from './esm-loader';

export interface AgentDefinitionView {
  defaultInstructions: string;
  hardRules: string;
  orgInstructions: string | null;
}

@Injectable()
export class AgentDefinitionService {
  constructor(private readonly prisma: PrismaService) {}

  async get(slug: string): Promise<AgentDefinitionView> {
    const tenantId = await this.requireTenantId(slug);
    const [org, engine] = await Promise.all([
      orgByTenantId(this.prisma, tenantId, { agentInstructions: true }),
      loadDiagnosisEngine(),
    ]);
    return {
      defaultInstructions: engine.BASE_INSTRUCTIONS,
      hardRules: engine.HARD_RULES,
      orgInstructions: org?.agentInstructions ?? null,
    };
  }

  async put(slug: string, orgInstructions: string | null): Promise<AgentDefinitionView> {
    const tenantId = await this.requireTenantId(slug);
    const parsed = SetAgentInstructionsSchema.safeParse({ orgInstructions });
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
    }
    // Normalize empty/whitespace-only to null — revert semantics (spec's Edge Cases).
    const trimmed = parsed.data.orgInstructions?.trim() || null;

    await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.update({ where: { id: tenantId }, data: { agentInstructions: trimmed } }),
    );

    return this.get(slug);
  }

  private async requireTenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new BadRequestException(`unknown organization "${slug}"`);
    return tenantId;
  }
}
