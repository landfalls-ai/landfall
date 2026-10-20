// artifacts.controller.ts — the shared-artifacts REST surface (feature 025).
// Same /o/:slug guard pattern as EdgeController: SessionAuthGuard verifies the
// native session (attaches req.user) and PoliciesGuard checks `member` on the
// org (tenant from :slug). humanActorId is ALWAYS the verified session subject,
// never the body. Audited by the global AuditInterceptor (rejections too).
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { ArtifactsService, type UploadArtifactInput } from './artifacts.service';

/**
 * The minimal HTTP-response surface the open endpoint needs (an express
 * Response at runtime via @nestjs/platform-express). Typed locally so the
 * controller carries no direct `express` type dependency.
 */
interface HttpResponse {
  setHeader(name: string, value: string): void;
  status(code: number): HttpResponse;
  send(body: Buffer): void;
}

@Controller('o/:slug/incidents/:incidentId/artifacts')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class ArtifactsController {
  constructor(private readonly artifacts: ArtifactsService) {}

  /** Share a locally-created artifact into the room (US1/US3). 201. */
  @Post()
  @HttpCode(201)
  share(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: UploadArtifactInput,
    @Req() req: SessionRequest,
  ) {
    return this.artifacts.share(slug, incidentId, req.user!.sub, body);
  }

  /** List shared artifacts (US1); `?humanActorId=` narrows to one participant. */
  @Get()
  list(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Query('humanActorId') humanActorId?: string,
  ) {
    return this.artifacts.list(slug, incidentId, humanActorId || undefined);
  }

  /**
   * Safe-fetch the artifact bytes for the sandboxed viewer (US2). Streams the
   * bytes with the deny-all hardening headers so an HTML artifact renders
   * INERTLY (no script exec, no exfiltration, no container escape). Served for
   * an isolated content origin in prod. 404 (no leak) for an unknown /
   * cross-incident / cross-tenant id (SC-004).
   */
  @Get(':artifactId/open')
  async open(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('artifactId') artifactId: string,
    @Res() res: HttpResponse,
  ): Promise<void> {
    const art = await this.artifacts.open(slug, incidentId, artifactId);

    // Hardening headers (research D1 / contracts/http-api.md). The `sandbox`
    // CSP directive + deny-all sources mean the document cannot run scripts,
    // reach the network, submit forms, or set a base URI; nosniff pins the
    // declared type; the disposition filename is the sanitized display label.
    const disposition = art.safeRenderMode === 'download' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', art.contentType);
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; base-uri 'none'; form-action 'none'; sandbox",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${encodeURIComponent(art.filename)}"`,
    );
    res.status(200).send(art.bytes);
  }
}
