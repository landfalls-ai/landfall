// agent-definition.service.ts — feature 20260819 (Org-Editable Agent
// Definitions, "Beacon"). Publishes the Diagnosis Agent's real default
// text (BASE_INSTRUCTIONS/HARD_RULES, from libs/diagnosis-agent via
// loadDiagnosisEngine()) verbatim — never re-typed here (FR-001).
//
// specs/20260921-101054-war-room-chat-context (FR-025, research.md R9): the
// org's guidance now lives in the append-only `org_instruction_versions` table
// behind `InstructionsService`. `get` reads the current version's body and
// falls back to the legacy `Organization.agentInstructions` column while no
// version exists; `put` appends a new version, carrying the current component
// sections forward so a save from the legacy Beacon panel doesn't blank out
// what the newer editor wrote, and `InstructionsService.save` mirrors the
// body back into the legacy column. Nothing here touches the column directly
// any more.
//
// PR review finding (concurrent-edit data loss): the claim above used to read
// "so a save from the legacy Beacon panel can never drop what the newer
// editor wrote" — true only for the ordering it was written for. Re-reading
// `current.componentSections` right before writing is racy on its own: two
// concurrent writers (or one hitting this route, one hitting
// `PUT /o/:slug/instructions` directly) can still interleave between the read
// and the write. `put()` now requires the caller's `baseVersion` — the
// version it read before editing — and forwards it to `InstructionsService
// .save()` unchanged: the echoed `componentSections` only ever reaches the
// database when `baseVersion` still matches the document's real current
// version at write time (checked fresh, inside the same transaction as the
// write). A stale caller gets the 409 `ConflictException` like any other
// writer of this document; nothing is silently dropped.
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { SetAgentInstructionsSchema } from '@landfall/contracts';
import { InstructionsService } from '../instructions/instructions.service';
import { loadDiagnosisEngine } from './esm-loader';

export interface AgentDefinitionView {
  defaultInstructions: string;
  hardRules: string;
  orgInstructions: string | null;
  /** The instructions document's current version (PR review finding): round
   * -trip it as `baseVersion` on the next `put()` so a stale save is refused
   * with a 409 instead of silently overwriting a concurrent edit. */
  version: number;
}

@Injectable()
export class AgentDefinitionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly instructions: InstructionsService,
  ) {}

  async get(slug: string): Promise<AgentDefinitionView> {
    const tenantId = await this.requireTenantId(slug);
    const [orgInstructions, engine, current] = await Promise.all([
      // With no component pinned this is exactly "current body, else the
      // legacy column, else null" — the one fallback rule, not a second copy.
      this.instructions.orgInstructionsForRun(tenantId, []),
      loadDiagnosisEngine(),
      this.instructions.current(tenantId),
    ]);
    return {
      defaultInstructions: engine.BASE_INSTRUCTIONS,
      hardRules: engine.HARD_RULES,
      orgInstructions,
      version: current.version,
    };
  }

  /**
   * `baseVersion` is the version the caller last read (from `get()`'s
   * `version`) — required, never re-derived here, so a stale save is refused
   * with the same 409 `PUT /o/:slug/instructions` gives any other writer
   * (PR review finding). The current component sections are still carried
   * forward so this legacy, sections-blind panel doesn't blank them out, but
   * that carry-forward only ever reaches the database when `baseVersion`
   * still matches at write time — `InstructionsService.save()` checks it
   * fresh, inside the same transaction as the write, so a version that moved
   * between this read and that write is caught rather than silently written.
   */
  async put(slug: string, orgInstructions: string | null, baseVersion: number, actorId = 'unknown'): Promise<AgentDefinitionView> {
    const tenantId = await this.requireTenantId(slug);
    const parsed = SetAgentInstructionsSchema.safeParse({ orgInstructions });
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
    }
    // Normalize empty/whitespace-only to an empty body — revert semantics
    // (spec's Edge Cases): the read then reports `null`.
    const body = parsed.data.orgInstructions?.trim() ?? '';
    const current = await this.instructions.current(tenantId);
    await this.instructions.save(tenantId, actorId, { body, componentSections: current.componentSections, baseVersion });
    return this.get(slug);
  }

  private async requireTenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new BadRequestException(`unknown organization "${slug}"`);
    return tenantId;
  }
}
