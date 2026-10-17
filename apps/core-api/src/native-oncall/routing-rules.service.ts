// routing-rules.service.ts — routing rules, the "Test rules" dry run and the
// auto-page approval (specs/20261017-oncall-routing-autopage, FR-001 to FR-004,
// FR-008; review 18).
//
// Admin writes, member reads (the controller decides who may call what). Every
// change is audited with `AuditService.record`, best-effort like the rest of
// native on-call. Positions are kept dense: the ordinary rules are 1..n in the
// order given and the catch-all, at most one, is n+1. A rewrite parks rows on
// negative positions first, so it never collides with itself even where the
// unique index is not deferred.
//
// The approval is append-only. Any change to the rules, or to a native policy
// they route to, changes the version, so a grant stops covering it by itself:
// there is no separate invalidation step to forget.
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { AuditService } from '@landfall/observability';
import { PrismaService, withTenant } from '@landfall/persistence';
import { decideRoutingOutcome, evaluateRouting, isRoutingExcludedSource } from '@landfall/oncall';
import {
  ROUTING_LIMITS,
  suggestCategoryForSource,
  type AutoPageApprovalView,
  type RoutingRuleCreate,
  type RoutingRulePatch,
  type RoutingRuleView,
  type RoutingTestAlert,
  type RoutingTestResult,
} from '@landfall/contracts';
import { loadPolicies } from './native-oncall-data';
import { autoPageApprovalView, autoPageAuthority, loadRoutingRules, pagedRoundsSince, routingRulesVersion, toRuleSpec } from './routing-data';

@Injectable()
export class RoutingRulesService {
  private readonly log = new Logger(RoutingRulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  async list(tenantId: string): Promise<{ items: RoutingRuleView[] }> {
    return { items: await loadRoutingRules(this.prisma, tenantId) };
  }

  async create(tenantId: string, actorId: string, body: RoutingRuleCreate): Promise<RoutingRuleView> {
    await this.assertPolicy(tenantId, body.action.policy);
    const existing = await loadRoutingRules(this.prisma, tenantId);
    if (existing.length >= ROUTING_LIMITS.rulesMax) throw new BadRequestException(`at most ${ROUTING_LIMITS.rulesMax} rules`);
    if (body.isCatchAll && existing.some((r) => r.isCatchAll)) throw new ConflictException({ reason: 'catch-all-exists', message: 'there is already a catch-all rule' });
    const row = await withTenant(this.prisma, tenantId, async (tx) => {
      const created = await tx.onCallRoutingRule.create({
        data: {
          tenantId,
          // Placed past every existing row, then renumbered with the rest.
          position: 1000 + existing.length,
          name: body.name,
          enabled: body.enabled,
          isCatchAll: Boolean(body.isCatchAll),
          conditions: (body.isCatchAll ? {} : body.conditions) as never,
          action: body.action as never,
          supportHours: (body.supportHours ?? null) as never,
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
      const ordinary = existing.filter((r) => !r.isCatchAll).map((r) => r.id);
      const catchAll = existing.find((r) => r.isCatchAll)?.id;
      const order = body.isCatchAll ? [...ordinary, created.id] : [...ordinary, created.id, ...(catchAll ? [catchAll] : [])];
      await renumber(tx, tenantId, order);
      return created;
    });
    await this.record(tenantId, actorId, 'oncall.routing.rule.created', row.id, { name: body.name, isCatchAll: Boolean(body.isCatchAll), policy: body.action.policy, urgency: body.action.urgency });
    return this.requireRule(tenantId, row.id);
  }

  async patch(tenantId: string, ruleId: string, actorId: string, body: RoutingRulePatch): Promise<RoutingRuleView> {
    const rule = await this.requireRule(tenantId, ruleId);
    if (body.action) await this.assertPolicy(tenantId, body.action.policy);
    if (body.conditions !== undefined) {
      const any = Object.values(body.conditions).some((v) => Array.isArray(v) && v.length > 0);
      if (rule.isCatchAll && any) throw new BadRequestException('a catch-all has no conditions');
      if (!rule.isCatchAll && !any) throw new BadRequestException('a rule needs at least one condition');
    }
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallRoutingRule.update({
        where: { id: ruleId },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
          ...(body.conditions !== undefined ? { conditions: body.conditions as never } : {}),
          ...(body.action !== undefined ? { action: body.action as never } : {}),
          ...(body.supportHours !== undefined ? { supportHours: (body.supportHours ?? null) as never } : {}),
          updatedBy: actorId,
        },
      }),
    );
    await this.record(tenantId, actorId, 'oncall.routing.rule.updated', ruleId, { fields: Object.keys(body).filter((k) => (body as Record<string, unknown>)[k] !== undefined) });
    return this.requireRule(tenantId, ruleId);
  }

  async remove(tenantId: string, ruleId: string, actorId: string): Promise<void> {
    const rule = await this.requireRule(tenantId, ruleId);
    await withTenant(this.prisma, tenantId, async (tx) => {
      await tx.onCallRoutingRule.delete({ where: { id: ruleId } });
      const rest = await tx.onCallRoutingRule.findMany({ where: { tenantId }, orderBy: [{ isCatchAll: 'asc' }, { position: 'asc' }], select: { id: true } });
      await renumber(tx, tenantId, rest.map((r) => r.id));
    });
    await this.record(tenantId, actorId, 'oncall.routing.rule.deleted', ruleId, { name: rule.name });
  }

  /** `ids` names every ordinary rule exactly once; the catch-all stays last. */
  async reorder(tenantId: string, actorId: string, ids: string[]): Promise<{ items: RoutingRuleView[] }> {
    const existing = await loadRoutingRules(this.prisma, tenantId);
    const ordinary = existing.filter((r) => !r.isCatchAll).map((r) => r.id);
    if (ids.length !== ordinary.length || !ids.every((id) => ordinary.includes(id))) {
      throw new BadRequestException('the order must name every rule except the catch-all, once each');
    }
    const catchAll = existing.find((r) => r.isCatchAll)?.id;
    await withTenant(this.prisma, tenantId, (tx) => renumber(tx, tenantId, [...ids, ...(catchAll ? [catchAll] : [])]));
    await this.record(tenantId, actorId, 'oncall.routing.rules.reordered', tenantId, { ids });
    return this.list(tenantId);
  }

  /**
   * "Test rules" (FR-003): what the rules would decide for a sample alert,
   * including the approval, the off switch and the cap, as of now. Writes and
   * sends nothing.
   */
  async test(tenantId: string, alert: RoutingTestAlert, now = new Date()): Promise<RoutingTestResult> {
    const rules = await loadRoutingRules(this.prisma, tenantId);
    const at = alert.at ? new Date(alert.at).toISOString() : now.toISOString();
    const evaluation = evaluateRouting(rules.map(toRuleSpec), {
      source: alert.source,
      severity: alert.severity,
      category: alert.category ?? suggestCategoryForSource(alert.source) ?? undefined,
      entityId: alert.entityId,
      state: alert.state,
      tags: alert.tags,
    }, at);
    const authority = await autoPageAuthority(this.prisma, tenantId, rules);
    let outcome: RoutingTestResult['outcome'] = decideRoutingOutcome({
      autoPageEnabled: this.config.autoPageEnabled,
      excludedReason: isRoutingExcludedSource(alert.source) ? `source:${alert.source}` : undefined,
      evaluation,
      approved: authority.valid,
    }).outcome;
    if (outcome === 'paged') {
      const since = new Date(now.getTime() - this.config.autoPageWindowMinutes * 60_000);
      const used = await withTenant(this.prisma, tenantId, (tx) => pagedRoundsSince(tx, tenantId, since));
      if (used >= this.config.autoPageMaxRounds) outcome = 'rate-limited';
    }
    const rule = evaluation.rule;
    const policyName = rule?.action.policy.provider === 'native' ? (await loadPolicies(this.prisma, tenantId, [rule.action.policy.id])).get(rule.action.policy.id)?.name : undefined;
    return {
      ruleId: rule?.id ?? null,
      ...(rule ? { ruleName: rule.name, policy: { ...rule.action.policy, ...(policyName ? { name: policyName } : {}) }, urgency: rule.action.urgency } : {}),
      ...(evaluation.effectiveUrgency ? { effectiveUrgency: evaluation.effectiveUrgency } : {}),
      hours: evaluation.hours,
      ...(evaluation.hours === 'hold' && evaluation.releaseAt ? { releaseAt: evaluation.releaseAt } : {}),
      ...(evaluation.zone ? { zone: evaluation.zone } : {}),
      outcome,
    };
  }

  async approval(tenantId: string): Promise<AutoPageApprovalView> {
    return autoPageApprovalView(this.prisma, tenantId);
  }

  /** Grant for the rules as they are NOW, computed server-side (never a client version). */
  async grant(tenantId: string, actorId: string): Promise<AutoPageApprovalView> {
    const rules = await loadRoutingRules(this.prisma, tenantId);
    if (!rules.some((r) => r.enabled)) throw new BadRequestException('there are no enabled routing rules to approve');
    const rulesVersion = await routingRulesVersion(this.prisma, tenantId, rules);
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallAutoPageApproval.create({ data: { tenantId, status: 'granted', rulesVersion, decidedBy: actorId } }),
    );
    await this.record(tenantId, actorId, 'oncall.autopage.approval.granted', tenantId, { rulesVersion });
    return this.approval(tenantId);
  }

  /** Idempotent: a no-op when already revoked or never granted. */
  async revoke(tenantId: string, actorId: string): Promise<AutoPageApprovalView> {
    const latest = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallAutoPageApproval.findFirst({ where: { tenantId }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }] }),
    );
    if (latest?.status === 'granted') {
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.onCallAutoPageApproval.create({ data: { tenantId, status: 'revoked', rulesVersion: latest.rulesVersion, decidedBy: actorId } }),
      );
      await this.record(tenantId, actorId, 'oncall.autopage.approval.revoked', tenantId, { rulesVersion: latest.rulesVersion });
    }
    return this.approval(tenantId);
  }

  // ---- helpers ----

  private async requireRule(tenantId: string, ruleId: string): Promise<RoutingRuleView> {
    const rule = (await loadRoutingRules(this.prisma, tenantId)).find((r) => r.id === ruleId);
    if (!rule) throw new NotFoundException('routing rule not found');
    return rule;
  }

  /** A native policy must be this org's and not archived. A PagerDuty policy is
   * read only to find responders, and is checked when it is used. */
  private async assertPolicy(tenantId: string, policy: { provider: 'native' | 'pagerduty'; id: string }): Promise<void> {
    if (policy.provider !== 'native') return;
    const p = (await loadPolicies(this.prisma, tenantId, [policy.id])).get(policy.id);
    if (!p || p.archivedAt) throw new BadRequestException('the policy must be an existing, non-archived escalation policy');
  }

  private async record(tenantId: string, actorId: string, action: string, targetId: string, metadata: Record<string, unknown>): Promise<void> {
    try {
      await this.audit.record({ tenantId, actorType: 'human', actorId, action, targetType: 'oncall_routing', targetId, outcome: 'allowed', metadata: metadata as never });
    } catch (e) {
      this.log.warn(`${action} audit write failed: ${(e as Error)?.message ?? e}`);
    }
  }
}

/** Rewrite positions to 1..n in `order`, parking every row first. */
async function renumber(
  tx: { onCallRoutingRule: { update(args: { where: { id: string }; data: { position: number } }): Promise<unknown> } },
  _tenantId: string,
  order: string[],
): Promise<void> {
  for (const [i, id] of order.entries()) await tx.onCallRoutingRule.update({ where: { id }, data: { position: -1 - i } });
  for (const [i, id] of order.entries()) await tx.onCallRoutingRule.update({ where: { id }, data: { position: i + 1 } });
}
