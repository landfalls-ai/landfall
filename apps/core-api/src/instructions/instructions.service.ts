// instructions.service.ts — the organization's instructions document
// (specs/20260921-101054-war-room-chat-context, FR-025, research.md R9,
// data-model.md `org_instruction_versions`). Tenant CONFIGURATION, not
// incident-timeline truth, the same precedent as `agentInstructions` before it.
//
// Append-only: every save is a new row with `version = max + 1`; the current
// document is the highest version; nothing is ever updated or deleted. The
// legacy `organizations.agent_instructions` column (feature 20260819) is the
// fallback while no version exists, and is SEEDED as version 1 by the first
// save when it is non-null, so an admin's first edit never loses what the
// column held. Every save also mirrors `body` back into that column, so any
// reader that still looks there sees the same text the versions table holds
// (there is exactly one such reader left, `diagnosis.service.ts`, and it is
// moving to `orgInstructionsForRun` in the same feature).
//
// This module depends on Prisma, Audit and Config ONLY — it is imported by
// DiagnosisModule and EdgeModule, both of which sit inside module cycles
// already (see edge.module.ts's header), and a dependency on either would
// close another.
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import {
  EMPTY_INSTRUCTIONS,
  InstructionsPutSchema,
  type InstructionsPut,
  type InstructionsView,
  type InstructionsVersionSummary,
} from '@landfall/contracts';

/** `actorId` stamped on the row seeded from the legacy column: nobody saved it
 * through this API, so no member is credited with it. */
export const LEGACY_SEED_ACTOR = 'system:legacy-column';

/** Audit action for every new version (research.md R9). */
export const INSTRUCTIONS_CHANGED_ACTION = 'instructions.changed';

/** Keep only string-valued entries of a stored JSONB `component_sections`. */
export function sanitizeSections(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

/**
 * The text the diagnosis run receives as `orgInstructions`: the body, then one
 * `## Component <id>` section per requested component id that has a section.
 * Pure; exported for its unit test. Returns null when nothing remains.
 */
export function composeForRun(
  body: string,
  sections: Record<string, string>,
  componentIds: readonly string[],
): string | null {
  const parts: string[] = [];
  const trimmedBody = body.trim();
  if (trimmedBody) parts.push(trimmedBody);
  const seen = new Set<string>();
  for (const id of componentIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const text = sections[id]?.trim();
    if (text) parts.push(`## Component ${id}\n${text}`);
  }
  return parts.length ? parts.join('\n\n') : null;
}

interface VersionRow {
  version: number;
  body: string;
  componentSections: unknown;
  actorId: string;
  createdAt: Date;
}

@Injectable()
export class InstructionsService {
  private readonly log = new Logger(InstructionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Slug → tenant id, through the RLS-safe resolver (never a bare slug read). */
  async requireTenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    return tenantId;
  }

  /** The highest version, or the empty document when none was ever saved. */
  async current(tenantId: string): Promise<InstructionsView> {
    const row = await withTenant(this.prisma, tenantId, (tx) => this.latest(tx, tenantId));
    return row ? toView(row) : { ...EMPTY_INSTRUCTIONS };
  }

  /** Every version, newest first, without bodies. */
  async versions(tenantId: string): Promise<InstructionsVersionSummary[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgInstructionVersion.findMany({
        where: { tenantId },
        orderBy: { version: 'desc' },
        select: { version: true, actorId: true, createdAt: true, body: true },
      }),
    );
    return rows.map((r) => ({
      version: r.version,
      actorId: r.actorId,
      createdAt: r.createdAt.toISOString(),
      bodyLength: r.body.length,
    }));
  }

  /**
   * Append a new version. Validates the bounds, seeds version 1 from the legacy
   * column on the very first save, writes `max + 1` in one tenant-scoped
   * transaction, retries ONCE when a concurrent save took the same number
   * (the `(tenant_id, version)` unique index is the arbiter), mirrors the body
   * into the legacy column, and records `instructions.changed`.
   */
  async save(tenantId: string, actorId: string, input: InstructionsPut): Promise<InstructionsView> {
    const parsed = InstructionsPutSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
    }
    const data = parsed.data;

    let row: VersionRow;
    try {
      row = await this.append(tenantId, actorId, data);
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      // Two admins saved at once and computed the same `max + 1`; the loser
      // re-reads and lands as the version after the winner's.
      row = await this.append(tenantId, actorId, data);
    }

    try {
      await this.audit.record({
        tenantId,
        actorType: 'human',
        actorId,
        action: INSTRUCTIONS_CHANGED_ACTION,
        targetType: 'organization',
        targetId: tenantId,
        outcome: 'allowed',
        metadata: {
          version: row.version,
          bodyLength: row.body.length,
          sections: Object.keys(data.componentSections).length,
        },
      });
    } catch (e) {
      // Best-effort, like every semantic audit write (organizations.service.ts's
      // governance precedent); the interceptor row exists regardless.
      this.log.warn(`instructions.changed audit write failed: ${(e as Error)?.message ?? e}`);
    }
    return toView(row);
  }

  /**
   * What the diagnosis run receives as `orgInstructions` (research.md R9):
   * the current body plus a `## Component <id>` section for each pinned
   * component that has one. Falls back to the legacy column when no version
   * exists; null when both are empty.
   */
  async orgInstructionsForRun(tenantId: string, componentIds: readonly string[]): Promise<string | null> {
    const found = await withTenant(this.prisma, tenantId, async (tx) => {
      const row = await this.latest(tx, tenantId);
      if (row) return { body: row.body, sections: sanitizeSections(row.componentSections) };
      const org = await tx.organization.findUnique({
        where: { id: tenantId },
        select: { agentInstructions: true },
      });
      return { body: org?.agentInstructions ?? '', sections: {} as Record<string, string> };
    });
    return composeForRun(found.body, found.sections, componentIds);
  }

  // ---- internals ----

  private latest(tx: Prisma.TransactionClient, tenantId: string): Promise<VersionRow | null> {
    return tx.orgInstructionVersion.findFirst({
      where: { tenantId },
      orderBy: { version: 'desc' },
      select: { version: true, body: true, componentSections: true, actorId: true, createdAt: true },
    });
  }

  private append(tenantId: string, actorId: string, data: InstructionsPut): Promise<VersionRow> {
    return withTenant(this.prisma, tenantId, async (tx) => {
      const head = await tx.orgInstructionVersion.findFirst({
        where: { tenantId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      let next = (head?.version ?? 0) + 1;
      if (!head) {
        // First save: keep what the legacy column held as version 1 so the
        // admin's edit becomes version 2 and nothing is silently lost.
        const org = await tx.organization.findUnique({
          where: { id: tenantId },
          select: { agentInstructions: true },
        });
        const legacy = org?.agentInstructions;
        if (typeof legacy === 'string' && legacy.trim()) {
          await tx.orgInstructionVersion.create({
            data: { tenantId, version: 1, body: legacy, componentSections: {}, actorId: LEGACY_SEED_ACTOR },
          });
          next = 2;
        }
      }
      const row = await tx.orgInstructionVersion.create({
        data: {
          tenantId,
          version: next,
          body: data.body,
          componentSections: data.componentSections as Prisma.InputJsonObject,
          actorId,
        },
        select: { version: true, body: true, componentSections: true, actorId: true, createdAt: true },
      });
      // Mirror for the legacy column's remaining readers; `null` keeps that
      // column's own "empty means default" convention.
      await tx.organization.update({
        where: { id: tenantId },
        data: { agentInstructions: data.body.trim() || null },
      });
      return row;
    });
  }
}

function toView(row: VersionRow): InstructionsView {
  return {
    version: row.version,
    body: row.body,
    componentSections: sanitizeSections(row.componentSections),
    updatedAt: row.createdAt.toISOString(),
    updatedBy: row.actorId,
  };
}

function isUniqueViolation(e: unknown): boolean {
  return (
    (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') ||
    (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002')
  );
}
