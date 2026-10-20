// declared-intent.controller.ts — the REST surface for a declared local
// investigation intent (story #192, task #231), plus the admin setting that
// gates it.
//
// Two controllers, two different gates, deliberately in one file so the
// relationship is impossible to miss: members declare, admins enable. They are
// separate `@Controller`s rather than one with mixed decorators because
// `@RequirePermission` is a controller-level contract here, and mixing 'member'
// and 'admin' routes under one class is exactly how a route ends up on the
// wrong side of that.
import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  DeclaredIntentSchema,
  SetEdgeAutoAttachSchema,
  type DeclaredIntent,
  type EdgeAutoAttachView,
  type IntentOutcome,
  type SetEdgeAutoAttach,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { DeclaredIntentService } from './declared-intent.service';
import {
  SessionThrottlerGuard,
  INTENT_RATE_LIMIT,
  INTENT_RATE_TTL_MS,
} from './session-throttle.guard';

@Controller('o/:slug/edge/declared-intent')
// ReadOnlyRoleGuard: a declaration can open a room (join-before-create), so a
// viewer is refused here like on every incident write (issue #2408). It leaves
// the unknown-organization case to this controller's own 404.
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
// notFoundOnUnresolved: an unknown slug must look identical to a disabled
// org (see DeclaredIntentService.requireEnabledTenant) — a 403 here instead
// would tell the caller "this org exists and could turn the feature on",
// which is exactly the leak this endpoint's design forbids.
@RequirePermission('member', { objectType: 'organization', param: 'slug', notFoundOnUnresolved: true })
export class DeclaredIntentController {
  constructor(private readonly intents: DeclaredIntentService) {}

  /**
   * Report a classified investigation intent.
   *
   * 200 rather than 201: this creates nothing by itself. Whether anything is
   * created is the resolver's call (#235), and the response says which.
   *
   * The body is validated by `DeclaredIntentSchema`, which is `.strict()` — an
   * unknown key is a 400 and never reaches the service. That refusal is the
   * mechanism behind "nothing unclassified is persisted": a client that tried
   * to attach a raw command line is told no, rather than quietly having it
   * dropped and believing it was accepted.
   *
   * The actor is `req.user.sub` — the verified session subject. There is no
   * body field that names a member, by design.
   */
  @Post()
  @HttpCode(200)
  @UseGuards(SessionThrottlerGuard)
  @Throttle({ default: { limit: INTENT_RATE_LIMIT, ttl: INTENT_RATE_TTL_MS } })
  declare(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(DeclaredIntentSchema)) body: DeclaredIntent,
    @Req() req: SessionRequest,
  ): Promise<IntentOutcome> {
    return this.intents.declare(slug, req.user!.sub, body);
  }
}

/**
 * The org-wide enable flag. Same shape and same admin gate as feature 024's
 * guest-join setting, for the same reason: this decides whether members' local
 * machines may report anything at all, so it belongs to whoever administers the
 * organization and nobody else. Changes are recorded by the global
 * AuditInterceptor.
 */
@Controller('o/:slug/edge/auto-attach')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class EdgeAutoAttachController {
  constructor(private readonly intents: DeclaredIntentService) {}

  @Get()
  get(@Param('slug') slug: string): Promise<EdgeAutoAttachView> {
    return this.intents.getAutoAttach(slug);
  }

  @Put()
  set(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(SetEdgeAutoAttachSchema)) body: SetEdgeAutoAttach,
  ): Promise<EdgeAutoAttachView> {
    return this.intents.setAutoAttach(slug, body.edgeAutoAttachEnabled);
  }
}
