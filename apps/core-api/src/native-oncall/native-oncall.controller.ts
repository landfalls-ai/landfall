// native-oncall.controller.ts — `/o/:slug/oncall/native/*`
// (specs/20261017-130858-native-oncall, contracts/http.md, review #10).
//
// The class is admin-only; reads and override create/delete narrow it to
// `member` per method (NestJS getAllAndOverride, the escalation-config shape).
// The self rule for overrides lives in the service: a member may only name
// themselves, and may remove only what they created; an admin may do either for
// anyone. A guest has no organization membership and no `:incidentId` here, so
// the member check refuses them. Another organization's ids are a 404.
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import {
  NativeLayersPutSchema,
  NativeOnCallSourcePutSchema,
  NativeOverrideCreateSchema,
  NativePolicyCreateSchema,
  NativePolicyPatchSchema,
  NativeScheduleCreateSchema,
  NativeSchedulePatchSchema,
  NativeShiftsQuerySchema,
  NativeTimelineQuerySchema,
  RoutingRuleCreateSchema,
  RoutingRulePatchSchema,
  RoutingRulesOrderSchema,
  RoutingTestRequestSchema,
  type AutoPageApprovalView,
  type RoutingRuleCreate,
  type RoutingRulePatch,
  type RoutingRuleView,
  type RoutingRulesOrder,
  type RoutingTestRequest,
  type RoutingTestResult,
  type NativeLayersPut,
  type NativeOnCallSourcePut,
  type NativeOverrideCreate,
  type NativePolicyCreate,
  type NativePolicyPatch,
  type NativeScheduleCreate,
  type NativeSchedulePatch,
  type NativeShiftsQuery,
  type NativeTimelineQuery,
} from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { MeService } from '../onboarding/me.service';
import {
  NativeOnCallService,
  type OverrideView,
  type PolicyView,
  type ScheduleDetailView,
  type ScheduleSummaryView,
  type ShiftsView,
  type TimelineView,
  type SourceView,
} from './native-oncall.service';
import { RoutingRulesService } from './routing-rules.service';

const MEMBER = { objectType: 'organization', param: 'slug' } as const;

@Controller('o/:slug/oncall/native')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', MEMBER)
export class NativeOnCallController {
  constructor(
    private readonly oncall: NativeOnCallService,
    private readonly me: MeService,
    private readonly routing: RoutingRulesService,
  ) {}

  /** The caller's `User.id`: for a Keycloak session `sub` is not it
   * (`org-admin.ts`'s note), so it is resolved, never assumed. */
  private async actor(req: SessionRequest): Promise<string> {
    const sub = req.user!.sub;
    return (await this.me.resolveUserId(sub, req.user!.issuer).catch(() => null)) ?? sub;
  }

  // ---- schedules ----

  @Get('schedules')
  @RequirePermission('member', MEMBER)
  async listSchedules(@Param('slug') slug: string): Promise<{ items: ScheduleSummaryView[] }> {
    return this.oncall.listSchedules(await this.oncall.requireTenantId(slug));
  }

  @Post('schedules')
  @HttpCode(201)
  async createSchedule(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(NativeScheduleCreateSchema)) body: NativeScheduleCreate,
    @Req() req: SessionRequest,
  ): Promise<ScheduleSummaryView> {
    return this.oncall.createSchedule(await this.oncall.requireTenantId(slug), await this.actor(req), body);
  }

  @Get('schedules/:id')
  @RequirePermission('member', MEMBER)
  async getSchedule(@Param('slug') slug: string, @Param('id') id: string, @Req() req: SessionRequest): Promise<ScheduleDetailView> {
    return this.oncall.getSchedule(await this.oncall.requireTenantId(slug), id, await this.actor(req));
  }

  @Patch('schedules/:id')
  async patchSchedule(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(NativeSchedulePatchSchema)) body: NativeSchedulePatch,
    @Req() req: SessionRequest,
  ): Promise<ScheduleSummaryView> {
    return this.oncall.patchSchedule(await this.oncall.requireTenantId(slug), id, await this.actor(req), body);
  }

  @Post('schedules/:id/archive')
  @HttpCode(204)
  async archiveSchedule(@Param('slug') slug: string, @Param('id') id: string, @Req() req: SessionRequest): Promise<void> {
    await this.oncall.archiveSchedule(await this.oncall.requireTenantId(slug), id, await this.actor(req));
  }

  @Put('schedules/:id/layers')
  @HttpCode(200)
  async putLayers(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(NativeLayersPutSchema)) body: NativeLayersPut,
    @Req() req: SessionRequest,
  ): Promise<ScheduleDetailView> {
    return this.oncall.putLayers(await this.oncall.requireTenantId(slug), id, await this.actor(req), body.layers);
  }

  @Get('schedules/:id/shifts')
  @RequirePermission('member', MEMBER)
  async shifts(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(NativeShiftsQuerySchema)) query: NativeShiftsQuery,
  ): Promise<ShiftsView> {
    return this.oncall.shifts(await this.oncall.requireTenantId(slug), id, query.from, query.to);
  }

  @Get('schedules/:id/timeline')
  @RequirePermission('member', MEMBER)
  async timeline(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(NativeTimelineQuerySchema)) query: NativeTimelineQuery,
  ): Promise<TimelineView> {
    return this.oncall.timeline(await this.oncall.requireTenantId(slug), id, query.from, query.to);
  }

  // ---- overrides: members for themselves, admins for anyone ----

  @Post('schedules/:id/overrides')
  @HttpCode(201)
  @RequirePermission('member', MEMBER)
  async createOverride(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(NativeOverrideCreateSchema)) body: NativeOverrideCreate,
    @Req() req: SessionRequest,
  ): Promise<OverrideView> {
    return this.oncall.createOverride(await this.oncall.requireTenantId(slug), id, await this.actor(req), body);
  }

  @Delete('schedules/:id/overrides/:overrideId')
  @HttpCode(204)
  @RequirePermission('member', MEMBER)
  async deleteOverride(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Param('overrideId') overrideId: string,
    @Req() req: SessionRequest,
  ): Promise<void> {
    await this.oncall.deleteOverride(await this.oncall.requireTenantId(slug), id, overrideId, await this.actor(req));
  }

  // ---- policies ----

  @Get('policies')
  @RequirePermission('member', MEMBER)
  async listPolicies(@Param('slug') slug: string): Promise<{ items: PolicyView[] }> {
    return this.oncall.listPolicies(await this.oncall.requireTenantId(slug));
  }

  @Post('policies')
  @HttpCode(201)
  async createPolicy(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(NativePolicyCreateSchema)) body: NativePolicyCreate,
    @Req() req: SessionRequest,
  ): Promise<PolicyView> {
    return this.oncall.createPolicy(await this.oncall.requireTenantId(slug), await this.actor(req), body);
  }

  @Patch('policies/:id')
  async patchPolicy(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(NativePolicyPatchSchema)) body: NativePolicyPatch,
    @Req() req: SessionRequest,
  ): Promise<PolicyView> {
    return this.oncall.patchPolicy(await this.oncall.requireTenantId(slug), id, await this.actor(req), body);
  }

  @Post('policies/:id/archive')
  @HttpCode(204)
  async archivePolicy(@Param('slug') slug: string, @Param('id') id: string, @Req() req: SessionRequest): Promise<void> {
    await this.oncall.archivePolicy(await this.oncall.requireTenantId(slug), id, await this.actor(req));
  }

  // ---- source ----

  @Get('source')
  @RequirePermission('member', MEMBER)
  async getSource(@Param('slug') slug: string, @Req() req: SessionRequest): Promise<SourceView> {
    return this.oncall.getSource(slug, await this.oncall.requireTenantId(slug), await this.actor(req));
  }

  @Put('source')
  @HttpCode(200)
  async putSource(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(NativeOnCallSourcePutSchema)) body: NativeOnCallSourcePut,
    @Req() req: SessionRequest,
  ): Promise<SourceView> {
    return this.oncall.putSource(slug, await this.oncall.requireTenantId(slug), await this.actor(req), body);
  }

  // ---- routing rules and automatic paging (specs/20261017-oncall-routing-autopage) ----

  @Get('routing/rules')
  @RequirePermission('member', MEMBER)
  async listRoutingRules(@Param('slug') slug: string): Promise<{ items: RoutingRuleView[] }> {
    return this.routing.list(await this.oncall.requireTenantId(slug));
  }

  @Post('routing/rules')
  @HttpCode(201)
  async createRoutingRule(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(RoutingRuleCreateSchema)) body: RoutingRuleCreate,
    @Req() req: SessionRequest,
  ): Promise<RoutingRuleView> {
    return this.routing.create(await this.oncall.requireTenantId(slug), await this.actor(req), body);
  }

  @Put('routing/rules/order')
  @HttpCode(200)
  async reorderRoutingRules(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(RoutingRulesOrderSchema)) body: RoutingRulesOrder,
    @Req() req: SessionRequest,
  ): Promise<{ items: RoutingRuleView[] }> {
    return this.routing.reorder(await this.oncall.requireTenantId(slug), await this.actor(req), body.ids);
  }

  @Patch('routing/rules/:id')
  async patchRoutingRule(
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(RoutingRulePatchSchema)) body: RoutingRulePatch,
    @Req() req: SessionRequest,
  ): Promise<RoutingRuleView> {
    return this.routing.patch(await this.oncall.requireTenantId(slug), id, await this.actor(req), body);
  }

  @Delete('routing/rules/:id')
  @HttpCode(204)
  async deleteRoutingRule(@Param('slug') slug: string, @Param('id') id: string, @Req() req: SessionRequest): Promise<void> {
    await this.routing.remove(await this.oncall.requireTenantId(slug), id, await this.actor(req));
  }

  /** Admin only: the dry run reads the approval and the cap, and pages nobody. */
  @Post('routing/test')
  @HttpCode(200)
  async testRouting(
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(RoutingTestRequestSchema)) body: RoutingTestRequest,
  ): Promise<RoutingTestResult> {
    return this.routing.test(await this.oncall.requireTenantId(slug), body.alert);
  }

  @Get('routing/approval')
  @RequirePermission('member', MEMBER)
  async getAutoPageApproval(@Param('slug') slug: string): Promise<AutoPageApprovalView> {
    return this.routing.approval(await this.oncall.requireTenantId(slug));
  }

  @Post('routing/approval')
  @HttpCode(200)
  async grantAutoPageApproval(@Param('slug') slug: string, @Req() req: SessionRequest): Promise<AutoPageApprovalView> {
    return this.routing.grant(await this.oncall.requireTenantId(slug), await this.actor(req));
  }

  @Delete('routing/approval')
  @HttpCode(200)
  async revokeAutoPageApproval(@Param('slug') slug: string, @Req() req: SessionRequest): Promise<AutoPageApprovalView> {
    return this.routing.revoke(await this.oncall.requireTenantId(slug), await this.actor(req));
  }
}
