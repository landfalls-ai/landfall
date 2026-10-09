// org-memory-admin.controller.ts — Story 6: an org admin can view every
// current entry (including conflicted/downgraded — FR-012, Story 6 scenario
// 4), correct one (also resolves a conflict back to `active`), or delete one.
// Admin-gated exactly like every other admin-only mutation surface in this
// platform (contracts/admin-api.md) — no new permission tier (R11).
import { Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, UseGuards, Req } from '@nestjs/common';
import { z } from 'zod';
import { OrgTenantId, PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService } from '@landfall/persistence';
import { computeTags, MEMORY_STORE, MemoryNotFoundError, nextStatus, type MemoryStore } from '@landfall/org-memory';
import { CorrectMemoryEntrySchema, CreateMemoryEntrySchema, RetireMemoryEntrySchema, type CorrectMemoryEntry, type RetireMemoryEntry } from '@landfall/contracts';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { OrgMemoryReadService } from './org-memory-read.service';
import { isUuid } from '../common/is-uuid';
import { MemoryEntryPresenter, type MemoryEntryListItem } from './memory-entry-presenter';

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
export async function resolveActorDisplayName(prisma: PrismaService, sub: string, issuer?: string): Promise<string> {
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
  return displayName || user?.email?.split('@')[0] || sub;
}

/**
 * The acting person's own `User.id`, for an audit record
 * (specs/20261002-second-brain-vault: `memory.vault.exported`). The same
 * two-branch lookup as {@link resolveActorDisplayName}, for the same reason it
 * is not `MeService.resolveUserId`: importing `OnboardingModule` here closes a
 * module cycle. A Keycloak subject is resolved through its identity row and is
 * never compared against a primary key; when it resolves to nobody the subject
 * itself is recorded, so the trail still says which credential acted.
 */
export async function resolveActorUserId(prisma: PrismaService, sub: string, issuer?: string): Promise<string> {
  if (issuer !== 'keycloak') return sub;
  const identity = await prisma.userIdentity.findFirst({ where: { provider: 'keycloak', subject: sub }, select: { userId: true } }).catch(() => null);
  return identity?.userId ?? sub;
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
    private readonly presenter: MemoryEntryPresenter,
  ) {}

  /** GET /o/:slug/memory — every entry, any status (FR-012, Story 6 scenario 4). */
  @Get()
  async list(@OrgTenantId() tenantId: string) {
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
    @OrgTenantId() tenantId: string,
    @Body(new ZodValidationPipe(CreateMemoryEntryWithExpirySchema)) body: CreateMemoryEntryWithExpiry,
    @Req() req: SessionRequest,
  ) {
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
    @OrgTenantId() tenantId: string,
    @Param('entryId') entryId: string,
    @Body(new ZodValidationPipe(CorrectMemoryEntrySchema)) body: CorrectMemoryEntry,
    @Req() req: SessionRequest,
  ) {
    return or404(this.repo.correct(tenantId, entryId, req.user!.sub, body));
  }

  /** DELETE /o/:slug/memory/:entryId — event-sourced; row retained, excluded
   * from every retrieval path from this point on (FR-014). */
  @Delete(':entryId')
  @HttpCode(204)
  async remove(@OrgTenantId() tenantId: string, @Param('entryId') entryId: string, @Req() req: SessionRequest): Promise<void> {
    await or404(this.repo.delete(tenantId, entryId, req.user!.sub));
  }

  /** POST /o/:slug/memory/:entryId/retire
   * (specs/20261002-second-brain-learning-cycle, FR-021): an administrator
   * retires a belief with a reason. It stops being offered (a downgraded
   * entry is in no retrieval path) and stays readable, with the reason and
   * who retired it in its history. Nothing is deleted.
   *
   * The same 404 for an unknown id and for an entry that cannot be retired
   * (already retired, or deleted), like `correct` above: a caller cannot tell
   * the two apart. Retiring is the store's own `downgrade`, so it is one more
   * `memory.entry.downgraded` event, not a new kind of state. */
  @Post(':entryId/retire')
  @HttpCode(200)
  async retire(
    @OrgTenantId() tenantId: string,
    @Param('entryId') entryId: string,
    @Body(new ZodValidationPipe(RetireMemoryEntrySchema)) body: RetireMemoryEntry,
    @Req() req: SessionRequest,
  ): Promise<{ entry: MemoryEntryListItem }> {
    const current = isUuid(entryId) ? await this.repo.getById(tenantId, entryId) : null;
    if (!current || !nextStatus(current.status, 'memory.entry.downgraded')) throw new NotFoundException();
    const actorUserId = req.user!.sub;
    const actorName = await resolveActorDisplayName(this.prisma, actorUserId, req.user!.issuer);
    await this.repo.downgrade(tenantId, entryId, { reason: body.reason, actor: `user:${actorUserId}`, actorName });
    const retired = await this.repo.getById(tenantId, entryId);
    if (!retired) throw new NotFoundException();
    const [entry] = await this.presenter.toListItems(tenantId, [retired]);
    return { entry };
  }

}
