// org-memory-admin.controller.ts — Story 6: an org admin can view every
// current entry (including conflicted/downgraded — FR-012, Story 6 scenario
// 4), correct one (also resolves a conflict back to `active`), or delete one.
// Admin-gated exactly like every other admin-only mutation surface in this
// platform (contracts/admin-api.md) — no new permission tier (R11).
import { Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, UseGuards, Req } from '@nestjs/common';
import { z } from 'zod';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { resolveTenantIdBySlug, PrismaService } from '@landfall/persistence';
import { computeTags, MEMORY_STORE, MemoryNotFoundError, type MemoryStore } from '@landfall/org-memory';
import { CorrectMemoryEntrySchema, CreateMemoryEntrySchema, type CorrectMemoryEntry } from '@landfall/contracts';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { OrgMemoryReadService } from './org-memory-read.service';

/**
 * specs/20260921-101054-war-room-chat-context (T057): `POST /o/:slug/memory`
 * also accepts an optional `expiresAt` — an admin's hand-written entry can
 * carry the same expiry an accepted in-room proposal can
 * (`org_memory_entries.expires_at`, migration 0068). Built as a LOCAL
 * `.extend()` of the shared `CreateMemoryEntrySchema` (`@landfall/contracts`)
 * rather than widening that schema itself: `.extend()` on a `.strict()`
 * ZodObject preserves the strict (no-unknown-keys) behaviour while adding
 * the one new key, so every other consumer of `CreateMemoryEntrySchema` is
 * unaffected. Validation: an ISO 8601 datetime string strictly in the
 * future, or `null` (never-expires, the same as omitting the field). */
export const CreateMemoryEntryWithExpirySchema = CreateMemoryEntrySchema.extend({
  expiresAt: z
    .string()
    .datetime()
    .refine((s) => Date.parse(s) > Date.now(), { message: 'expiresAt must be in the future' })
    .nullable()
    .optional(),
});
export type CreateMemoryEntryWithExpiry = z.infer<typeof CreateMemoryEntryWithExpirySchema>;

/** The port's `MemoryNotFoundError` (unknown id OR an invalid-state
 * correction — byte-identical by design) is this controller's 404, exactly
 * what the repository used to throw itself before pluggable-core T072. */
async function or404<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof MemoryNotFoundError) throw new NotFoundException();
    throw e;
  }
}

/** Grandbo epic (Story 3, research.md R12) — resolves an acting admin's real
 * display name, never `SessionUser.displayName` (Keycloak-token-only,
 * `undefined` for a native session — senior review M4). Deliberately
 * reimplements just the two-branch lookup `MeService.findUser()` already does
 * directly against `PrismaService`, rather than importing `OnboardingModule`
 * for `MeService` itself — that import closes a real cycle
 * (`OrganizationsModule` -> `DemoModule` -> `DiagnosisModule` ->
 * `OrgMemoryModule` -> `OnboardingModule` -> `OrganizationsModule`), caught
 * live by the integration suite when first tried (see `org-memory.module.ts`). */
async function resolveActorDisplayName(prisma: PrismaService, sub: string, issuer?: string): Promise<string> {
  const user =
    issuer === 'keycloak'
      ? await prisma.userIdentity.findFirst({ where: { provider: 'keycloak', subject: sub }, select: { user: true } }).then((i) => i?.user ?? null).catch(() => null)
      : // LANDFALL-MINTED-SUBJECT: `sub` here is `req.user.sub` on the admin-
        // gated `POST /o/:slug/memory` route — a credential Landfall itself
        // minted (native, tenant-OIDC, or an API key, per the identical
        // reasoning `me.service.ts`'s own marker states), so it IS our own
        // `User.id` and was never attacker-chosen. `identity-lookup-shape.
        // spec.ts` requires this marker on every site that resolves a
        // subject as a primary key.
        await prisma.user.findUnique({ where: { id: sub } }).catch(() => null);
  const displayName = user?.displayName?.trim();
  return displayName || user?.email || sub;
}

@Controller('o/:slug/memory')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class OrgMemoryAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: OrgMemoryReadService,
    // pluggable-core T075: the backend-neutral port — the audited admin path
    // is one of the two writers, both through the port (plugin-contract §6).
    @Inject(MEMORY_STORE) private readonly repo: MemoryStore,
  ) {}

  /** GET /o/:slug/memory — every entry, any status (FR-012, Story 6 scenario 4). */
  @Get()
  async list(@Param('slug') slug: string) {
    const tenantId = await this.resolveTenantId(slug);
    const entries = await this.read.listAllForAdmin(tenantId);
    return { entries };
  }

  /** POST /o/:slug/memory — Grandbo epic Story 3: an admin's direct,
   * manually-authored entry. `tags` computed here (not in the repository —
   * research.md R11) via the same pure `computeTags()` extraction already
   * uses, so the entry is retrievable by every existing consumer on the same
   * footing as an extracted one. `createdByName` resolved via `MeService`
   * (research.md R12 — never `req.user.displayName`, which is Keycloak-only
   * and would be `undefined` for a native session). */
  @Post()
  async create(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(CreateMemoryEntryWithExpirySchema)) body: CreateMemoryEntryWithExpiry,
    @Req() req: SessionRequest,
  ) {
    const tenantId = await this.resolveTenantId(slug);
    const actorUserId = req.user!.sub;
    const actorName = await resolveActorDisplayName(this.prisma, actorUserId, req.user!.issuer);
    const tags = computeTags([body.title, body.summary, body.subjectKey].join(' '));
    return this.repo.createManual(
      tenantId,
      {
        subjectType: body.subjectType,
        subjectKey: body.subjectKey,
        title: body.title,
        summary: body.summary,
        tags,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      },
      actorUserId,
      actorName,
    );
  }

  /** PATCH /o/:slug/memory/:entryId — correct; also resolves a conflict. */
  @Patch(':entryId')
  async correct(
    @Param('slug') slug: string,
    @Param('entryId') entryId: string,
    @Body(new ZodValidationPipe(CorrectMemoryEntrySchema)) body: CorrectMemoryEntry,
    @Req() req: SessionRequest,
  ) {
    const tenantId = await this.resolveTenantId(slug);
    return or404(this.repo.correct(tenantId, entryId, req.user!.sub, body));
  }

  /** DELETE /o/:slug/memory/:entryId — event-sourced; row retained, excluded
   * from every retrieval path from this point on (FR-014). */
  @Delete(':entryId')
  @HttpCode(204)
  async remove(@Param('slug') slug: string, @Param('entryId') entryId: string, @Req() req: SessionRequest): Promise<void> {
    const tenantId = await this.resolveTenantId(slug);
    await or404(this.repo.delete(tenantId, entryId, req.user!.sub));
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
    return id;
  }
}
