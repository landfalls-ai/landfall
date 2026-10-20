// room-context.controller.ts — the room-scope routes (feature 20260921-101054,
// `contracts/http.md`): `GET …/context/sources` for the roster strip, and
// (T038) `POST …/context/attachments` / `DELETE …/context/attachments/:seq`,
// which validate a `context.attached` ref server-side and append through
// `IncidentsService.appendEvent` as the session's own actor. The web may also
// append the raw event through `POST …/events`; the UI uses these routes so
// an attachment that names nothing is refused before it exists.
//
// Member-gated on the organization, like every other incident-scoped read
// (`governance-settings.controller.ts`'s pattern, member instead of admin);
// audited by the global AuditInterceptor.
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { ContextAttachedPayloadSchema, type TimelineEvent } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { RoomContextService, type AttachContextBody, type RoomSources } from './room-context.service';

/** The attachments body: `ContextAttachedPayloadSchema` minus `displayName`.
 * `appendEvent` stamps the session's display name on this human-only type,
 * but only when the user row resolves — so a client-supplied name is stripped
 * here rather than trusted as the fallback. */
const AttachContextBodySchema = ContextAttachedPayloadSchema.transform((parsed): AttachContextBody => {
  const { displayName, ...rest } = parsed;
  void displayName;
  return rest;
});

const AttachedSeqSchema = z.coerce.number().int().nonnegative();

@Controller('o/:slug/incidents/:incidentId/context')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class RoomContextController {
  constructor(private readonly context: RoomContextService) {}

  @Get('sources')
  sources(@Param('slug') slug: string, @Param('incidentId') incidentId: string): Promise<RoomSources> {
    return this.context.sources(slug, incidentId);
  }

  /** 201 with the appended `context.attached` row; 400 on a ref that names nothing. */
  @Post('attachments')
  @HttpCode(201)
  attach(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body(new ZodValidationPipe(AttachContextBodySchema)) body: AttachContextBody,
    @Req() req: SessionRequest,
  ): Promise<TimelineEvent> {
    return this.context.attach(slug, incidentId, req.user!.sub, body);
  }

  /** 201 with the appended `context.detached` row; 400 when `attachedSeq` is
   * not a live attachment. A DELETE that APPENDS is deliberate: the timeline
   * is the record (Principle IV), so removal is an event, never a deletion. */
  @Delete('attachments/:attachedSeq')
  @HttpCode(201)
  detach(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Param('attachedSeq') attachedSeq: string,
    @Req() req: SessionRequest,
  ): Promise<TimelineEvent> {
    const parsed = AttachedSeqSchema.safeParse(attachedSeq);
    if (!parsed.success) throw new BadRequestException('attachedSeq must be a non-negative integer');
    return this.context.detach(slug, incidentId, req.user!.sub, parsed.data);
  }
}
