// agent-definition.service.ts — feature 20260819 (Org-Editable Agent
// Definitions, "Beacon"). Publishes the Diagnosis Agent's real default
// text (BASE_INSTRUCTIONS/HARD_RULES, from libs/diagnosis-agent via
// loadDiagnosisEngine()) verbatim — never re-typed here (FR-001).
//
// specs/20260921-101054-war-room-chat-context (FR-025, research.md R9): the
// org's guidance now lives in the append-only `org_instruction_versions` table
// behind `InstructionsService`. `get` reads the current version's body and
// falls back to the legacy `Organization.agentInstructions` column while no
// version exists; `put` appends a new version (carrying the current component
// sections forward unchanged, so a save from the legacy Beacon panel can never
// drop what the newer editor wrote) and `InstructionsService.save` mirrors the
// body back into the legacy column. Nothing here touches the column directly
// any more.
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { SetAgentInstructionsSchema } from '@landfall/contracts';
import { InstructionsService } from '../instructions/instructions.service';
import { loadDiagnosisEngine } from './esm-loader';

export interface AgentDefinitionView {
  defaultInstructions: string;
  hardRules: string;
  orgInstructions: string | null;
}

@Injectable()
export class AgentDefinitionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly instructions: InstructionsService,
  ) {}

  async get(slug: string): Promise<AgentDefinitionView> {
    const tenantId = await this.requireTenantId(slug);
    const [orgInstructions, engine] = await Promise.all([
      // With no component pinned this is exactly "current body, else the
      // legacy column, else null" — the one fallback rule, not a second copy.
      this.instructions.orgInstructionsForRun(tenantId, []),
      loadDiagnosisEngine(),
    ]);
    return {
      defaultInstructions: engine.BASE_INSTRUCTIONS,
      hardRules: engine.HARD_RULES,
      orgInstructions,
    };
  }

  async put(slug: string, orgInstructions: string | null, actorId = 'unknown'): Promise<AgentDefinitionView> {
    const tenantId = await this.requireTenantId(slug);
    const parsed = SetAgentInstructionsSchema.safeParse({ orgInstructions });
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
    }
    // Normalize empty/whitespace-only to an empty body — revert semantics
    // (spec's Edge Cases): the read then reports `null`.
    const body = parsed.data.orgInstructions?.trim() ?? '';
    const current = await this.instructions.current(tenantId);
    await this.instructions.save(tenantId, actorId, { body, componentSections: current.componentSections });
    return this.get(slug);
  }

  private async requireTenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new BadRequestException(`unknown organization "${slug}"`);
    return tenantId;
  }
}
