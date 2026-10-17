// routing-data.ts — the tenant-scoped reads routing rules and automatic paging
// share between the admin routes (`RoutingRulesService`), the reactor and the
// escalation sweep (specs/20261017-oncall-routing-autopage, data-model.md).
// Plain functions over PrismaService, the `native-oncall-data.ts` shape, so the
// on-call module can use them without importing the routes' module. Every read
// is inside `withTenant` with an explicit tenant filter as well.
import { createHash } from 'node:crypto';
import { withTenant, type PrismaService } from '@landfall/persistence';
import { routedPolicyKeys, routingRulesCanonical, type RoutingRuleSpec } from '@landfall/oncall';
import type { AutoPageApprovalView, RoutingAction, RoutingConditions, RoutingRuleView, RoutingSupportHours } from '@landfall/contracts';
import { loadPolicies } from './native-oncall-data';

type RuleRow = {
  id: string;
  position: number;
  name: string;
  enabled: boolean;
  isCatchAll: boolean;
  conditions: unknown;
  action: unknown;
  supportHours: unknown;
};

/** A stored row as the On-call tab reads it. JSON columns are read defensively. */
export function ruleView(row: RuleRow): RoutingRuleView {
  const action = (row.action ?? {}) as Partial<RoutingAction>;
  return {
    id: row.id,
    position: row.position,
    name: row.name,
    enabled: row.enabled,
    isCatchAll: row.isCatchAll,
    conditions: row.isCatchAll ? {} : ((row.conditions ?? {}) as RoutingConditions),
    action: {
      policy: { provider: action.policy?.provider === 'pagerduty' ? 'pagerduty' : 'native', id: String(action.policy?.id ?? '') },
      urgency: action.urgency === 'low' || action.urgency === 'dynamic' ? action.urgency : 'high',
    },
    supportHours: row.supportHours && typeof row.supportHours === 'object' ? (row.supportHours as RoutingSupportHours) : null,
  };
}

export function toRuleSpec(v: RoutingRuleView): RoutingRuleSpec {
  return {
    id: v.id,
    name: v.name,
    enabled: v.enabled,
    isCatchAll: v.isCatchAll,
    conditions: v.conditions,
    action: v.action,
    supportHours: v.supportHours,
  };
}

/** The org's rules in evaluation order: by position, the catch-all last. */
export async function loadRoutingRules(prisma: PrismaService, tenantId: string): Promise<RoutingRuleView[]> {
  const rows = await withTenant(prisma, tenantId, (tx) =>
    tx.onCallRoutingRule.findMany({ where: { tenantId }, orderBy: [{ isCatchAll: 'asc' }, { position: 'asc' }] }),
  );
  return rows.map(ruleView);
}

/**
 * Each routed policy's fingerprint, keyed `provider:id` (data-model.md): a
 * native policy's steps (targets and waits), repeat and archived state; a
 * missing native policy reads as `missing`. A PagerDuty policy contributes its
 * id only (review 14), so a PagerDuty-side edit does not withdraw the approval.
 */
export async function routedPolicyFingerprints(prisma: PrismaService, tenantId: string, rules: readonly RoutingRuleSpec[]): Promise<Record<string, string>> {
  const keys = routedPolicyKeys(rules);
  const nativeIds = keys.filter((k) => k.startsWith('native:')).map((k) => k.slice('native:'.length));
  const policies = await loadPolicies(prisma, tenantId, nativeIds);
  const out: Record<string, string> = {};
  for (const key of keys) {
    if (!key.startsWith('native:')) {
      out[key] = '';
      continue;
    }
    const p = policies.get(key.slice('native:'.length));
    out[key] = p
      ? createHash('sha256')
          .update(JSON.stringify({ steps: p.steps.map((s) => ({ targets: s.targets.map((t) => [t.kind, t.id]), waitMinutes: s.waitMinutes })), repeat: p.repeat, archived: Boolean(p.archivedAt) }))
          .digest('hex')
      : 'missing';
  }
  return out;
}

/** The version an auto-page approval is bound to: sha256 of the canonical rules and routed policies. */
export async function routingRulesVersion(prisma: PrismaService, tenantId: string, rules?: readonly RoutingRuleView[]): Promise<string> {
  const specs = (rules ?? (await loadRoutingRules(prisma, tenantId))).map(toRuleSpec);
  const fingerprints = await routedPolicyFingerprints(prisma, tenantId, specs);
  return createHash('sha256').update(routingRulesCanonical(specs, fingerprints)).digest('hex');
}

/** The approval as the reactor and the sweep need it: valid, and who approved. */
export type AutoPageAuthority =
  | { valid: true; approvedByUserId: string; rulesVersion: string; decidedAt: string }
  | { valid: false; reason: 'no-approval' | 'approval-revoked' | 'approval-version-mismatch'; rulesVersion: string };

/** Valid when the latest row is `granted` and its version equals the current one. */
export async function autoPageAuthority(prisma: PrismaService, tenantId: string, rules?: readonly RoutingRuleView[]): Promise<AutoPageAuthority> {
  const [latest, rulesVersion] = await Promise.all([
    withTenant(prisma, tenantId, (tx) => tx.onCallAutoPageApproval.findFirst({ where: { tenantId }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }] })),
    routingRulesVersion(prisma, tenantId, rules),
  ]);
  if (!latest) return { valid: false, reason: 'no-approval', rulesVersion };
  if (latest.status !== 'granted') return { valid: false, reason: 'approval-revoked', rulesVersion };
  if (latest.rulesVersion !== rulesVersion) return { valid: false, reason: 'approval-version-mismatch', rulesVersion };
  return { valid: true, approvedByUserId: latest.decidedBy, rulesVersion, decidedAt: latest.decidedAt.toISOString() };
}

/** The approval card's view: a person by display name, never a raw id. */
export async function autoPageApprovalView(prisma: PrismaService, tenantId: string): Promise<AutoPageApprovalView> {
  const [latest, rulesVersion] = await Promise.all([
    withTenant(prisma, tenantId, (tx) => tx.onCallAutoPageApproval.findFirst({ where: { tenantId }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }] })),
    routingRulesVersion(prisma, tenantId),
  ]);
  if (!latest) return { valid: false, status: 'none', needsReapproval: false };
  const user = await prisma.user.findUnique({ where: { id: latest.decidedBy }, select: { displayName: true, email: true } }).catch(() => null);
  const decidedByName = user?.displayName?.trim() || user?.email?.split('@')[0] || 'a former member';
  const granted = latest.status === 'granted';
  const current = latest.rulesVersion === rulesVersion;
  return {
    valid: granted && current,
    status: granted ? 'granted' : 'revoked',
    needsReapproval: granted && !current,
    decidedAt: latest.decidedAt.toISOString(),
    decidedByName,
  };
}

/** Automatic rounds paged in the cap window (review 5): decisions whose `paged_at` is inside it. */
export async function pagedRoundsSince(
  tx: { onCallRoutingDecision: { count(args: { where: { tenantId: string; pagedAt: { gte: Date } } }): Promise<number> } },
  tenantId: string,
  since: Date,
): Promise<number> {
  return tx.onCallRoutingDecision.count({ where: { tenantId, pagedAt: { gte: since } } });
}
