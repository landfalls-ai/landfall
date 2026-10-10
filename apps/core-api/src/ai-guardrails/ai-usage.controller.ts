import { BadRequestException, Controller, Get, NotFoundException, Param, Query, Req, UseGuards } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import { requireOrgAdmin } from '../organizations/org-admin';
import { AiGuardrailsService, type UsageReport } from './ai-guardrails.service';

const DEFAULT_DAYS = 7;
const MAX_DAYS = 90;

/**
 * specs/20261010-cost-guardrails (FR-022): what this organization's AI use was, by day, kind and
 * model, with an estimated cost. Owner and admin only, and scoped to the one organization: another
 * organization's rows are invisible to the query (row-level security), not merely filtered.
 */
@Controller()
export class AiUsageController {
  constructor(
    private readonly guardrails: AiGuardrailsService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly me: MeService,
  ) {}

  @Get('o/:slug/ai-usage')
  @UseGuards(SessionAuthGuard)
  async usage(@Param('slug') slug: string, @Req() req: SessionRequest, @Query('days') days?: string): Promise<UsageReport> {
    const parsed = days === undefined || days === '' ? DEFAULT_DAYS : Number(days);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_DAYS) {
      throw new BadRequestException(`days must be a whole number from 1 to ${MAX_DAYS}`);
    }
    const userId = await this.me.resolveUserId(req.user!.sub, req.user!.issuer);
    if (!userId) throw new NotFoundException('User not found');
    // A bare by-slug read 404s under row-level security: resolve through the SECURITY DEFINER function.
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    await requireOrgAdmin(
      this.prisma,
      this.audit,
      tenantId,
      userId,
      'ai.usage.read',
      'ai',
      'You must be an owner or admin of this organization to read its AI usage',
    );
    return this.guardrails.usageReport(tenantId, parsed);
  }
}
