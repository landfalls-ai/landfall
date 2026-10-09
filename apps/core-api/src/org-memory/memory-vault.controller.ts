// memory-vault.controller.ts: contracts/vault.md section 3
// (specs/20261002-second-brain-vault). The Company second brain as a vault,
// for the people of the organization: the Wiki view reads `tree` and `page`,
// and "Download for Obsidian" reads `archive`.
//
// Member-gated, the same guard chain as the member-level memory reads
// (`OrgMemorySummaryController`): everything in the vault is something a
// member can already read in the second brain, page by page.
//
// All three routes are reads. `archive` additionally writes ONE audit record
// (`memory.vault.exported`): taking the whole brain out of Landfall in one
// file is the kind of read an organization wants to be able to see afterwards.
import { BadRequestException, Controller, Get, NotFoundException, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { OrgTenantId, PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService } from '@landfall/persistence';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { resolveActorUserId } from './org-memory-admin.controller';
import { MemoryVaultService, type VaultPageResponse, type VaultTreeResponse } from './memory-vault.service';

/** The longest path a request may ask for. A file name is at most 120 characters and the deepest folder is two levels. */
const MAX_PATH_CHARS = 400;

@Controller('o/:slug/memory/vault')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class MemoryVaultController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vault: MemoryVaultService,
  ) {}

  /** GET /o/:slug/memory/vault/tree: every file of the vault and the links between its Markdown pages. */
  @Get('tree')
  async tree(@Param('slug') slug: string, @OrgTenantId() tenantId: string): Promise<VaultTreeResponse> {
    return this.vault.tree(slug, tenantId);
  }

  /**
   * GET /o/:slug/memory/vault/page?path=: one page with its properties, body,
   * outgoing links and backlinks. A path that was an earlier title of a
   * lesson answers with the lesson and says where it was redirected from. An
   * unknown path is a 404 that offers the nearest pages.
   */
  @Get('page')
  async page(@Param('slug') slug: string, @OrgTenantId() tenantId: string, @Query('path') path?: string): Promise<VaultPageResponse> {
    const wanted = typeof path === 'string' ? path.trim() : '';
    if (!wanted) throw new BadRequestException('path is required');
    // The vault is not a file system and a path is only ever a name in it,
    // but a traversal-shaped path is refused outright rather than looked up.
    // eslint-disable-next-line no-control-regex
    if (wanted.length > MAX_PATH_CHARS || wanted.startsWith('/') || wanted.includes('\\') || /[\u0000-\u001f]/.test(wanted) || wanted.split('/').some((segment) => segment === '..')) {
      throw new BadRequestException('path must be a path inside the vault');
    }
    const page = await this.vault.page(slug, tenantId, wanted);
    if ('found' in page) throw new NotFoundException({ message: 'No such page in the second brain.', nearest: page.nearest });
    return page;
  }

  /** GET /o/:slug/memory/vault/archive: the whole vault as one zip, for Obsidian. Recorded in the audit trail. */
  @Get('archive')
  async archive(@Param('slug') slug: string, @OrgTenantId() tenantId: string, @Req() req: SessionRequest, @Res() res: ServerResponse): Promise<void> {
    const actorUserId = await resolveActorUserId(this.prisma, req.user!.sub, req.user!.issuer);
    const { bytes, filename } = await this.vault.archive(slug, tenantId, actorUserId);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 200;
    res.end(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  }
}
