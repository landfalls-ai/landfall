// architecture-map.controller.ts — contracts/http-api.md. EVERY route,
// mutating or read, carries PoliciesGuard + @RequirePermission (senior design
// review M3 — a SessionAuthGuard-only baseline would let any authenticated
// user read any org's map by slug). Class-level default is `member`
// (read-level); mutating routes override to `admin` at the method level,
// exactly the Nest getAllAndOverride precedent PoliciesGuard already relies
// on elsewhere in this codebase.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ArchitectureMapService, type UploadArchitectureDocInput } from './architecture-map.service';

/** M4/S4/S10: the minimal HTTP-response surface the admin-only download route
 * needs — mirrors ArtifactsController's own local interface exactly. */
interface HttpResponse {
  setHeader(name: string, value: string): void;
  status(code: number): HttpResponse;
  send(body: Buffer): void;
}

@Controller('o/:slug/architecture-map')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class ArchitectureMapController {
  constructor(private readonly service: ArchitectureMapService) {}

  @Post('sources')
  @HttpCode(202)
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async upload(@Param('slug') slug: string, @Body() body: UploadArchitectureDocInput, @Req() req: SessionRequest) {
    const result = await this.service.upload(slug, req.user!.sub, req.user!.sub, body);
    return result;
  }

  @Get('sources')
  listSources(@Param('slug') slug: string) {
    return this.service.listSources(slug);
  }

  @Get('sources/:sourceId')
  getSource(@Param('slug') slug: string, @Param('sourceId') sourceId: string) {
    return this.service.getSource(slug, sourceId);
  }

  /** M4/S4/S10: admin-only, raw original bytes, reusing ArtifactsController's
   * CSP-sandboxed streaming pattern verbatim. */
  @Get('sources/:sourceId/download')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  async download(@Param('slug') slug: string, @Param('sourceId') sourceId: string, @Res() res: HttpResponse): Promise<void> {
    const { bytes, contentType, filename } = await this.service.downloadSource(slug, sourceId);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; form-action 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
    res.status(200).send(bytes);
  }

  @Delete('sources/:sourceId')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  deleteSource(@Param('slug') slug: string, @Param('sourceId') sourceId: string) {
    return this.service.deleteSource(slug, sourceId);
  }

  @Get()
  getMap(@Param('slug') slug: string) {
    return this.service.getMap(slug);
  }

  // -- specs/20261002-second-brain-learning-cycle (contracts/rest.md section 3) --
  // All three are reads at the class-level `member` permission.

  /** The picture the second brain's Architecture view draws: active
   * resources and dependencies, each marked as assumed (known only from
   * incidents) or known. */
  @Get('picture')
  getPicture(@Param('slug') slug: string) {
    return this.service.getPicture(slug);
  }

  /** Why the brain believes a resource exists. 404 for an unknown one. */
  @Get('elements/:elementId/why')
  whyElement(@Param('slug') slug: string, @Param('elementId') elementId: string) {
    return this.service.whyElement(slug, elementId);
  }

  /** Why the brain believes one resource depends on another. */
  @Get('relationships/:relationshipId/why')
  whyRelationship(@Param('slug') slug: string, @Param('relationshipId') relationshipId: string) {
    return this.service.whyRelationship(slug, relationshipId);
  }

  @Patch('elements/:elementId')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  correctElement(@Param('slug') slug: string, @Param('elementId') elementId: string, @Body() patch: Record<string, unknown>, @Req() req: SessionRequest) {
    return this.service.correctElement(slug, elementId, patch, req.user!.sub);
  }

  @Patch('relationships/:relationshipId')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  correctRelationship(@Param('slug') slug: string, @Param('relationshipId') relationshipId: string, @Body() patch: Record<string, unknown>, @Req() req: SessionRequest) {
    return this.service.correctRelationship(slug, relationshipId, patch, req.user!.sub);
  }

  @Post('elements')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  createElement(
    @Param('slug') slug: string,
    @Body() body: { elementType: 'service' | 'component' | 'data_store' | 'external_dependency'; elementKey: string; title: string; summary: string; externalKind?: 'managed' | 'saas' },
    @Req() req: SessionRequest,
  ) {
    return this.service.createElement(slug, body, req.user!.sub, req.user!.sub);
  }

  /** contracts/http-api.md `POST .../relationships` — completes T038 (the
   * element route above shipped first; this was the noted gap). */
  @Post('relationships')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  createRelationship(@Param('slug') slug: string, @Body() body: { fromElementId: string; toElementId: string }, @Req() req: SessionRequest) {
    return this.service.createRelationship(slug, body, req.user!.sub, req.user!.sub);
  }

  @Post('conflicts/:conflictId/resolve')
  @RequirePermission('admin', { objectType: 'organization', param: 'slug' })
  resolveConflict(@Param('slug') slug: string, @Param('conflictId') conflictId: string, @Body() body: { resolution: 'keep_existing' | 'accept_incoming' }, @Req() req: SessionRequest) {
    return this.service.resolveConflict(slug, conflictId, body.resolution, req.user!.sub);
  }
}
