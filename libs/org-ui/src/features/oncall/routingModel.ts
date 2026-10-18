// routingModel.ts — pure helpers behind the routing rules panel
// (specs/20261017-oncall-routing-autopage). No React, no network: the rules the
// editor enforces and the sentences it shows are testable as plain data.
import type {
  AutoPageApprovalView,
  PolicyView,
  RoutingConditions,
  RoutingRuleInput,
  RoutingRuleView,
  RoutingSeverity,
  RoutingSupportHours,
  RoutingTestResult,
  RoutingUrgency,
} from '../../api/nativeOnCall';
import { alertSourceLabel } from '../../lib/alertSourceLabel';
import { WEEK_DAYS, blankRestriction } from './model';

/** Trigger sources a rule can match. PagerDuty and Opsgenie alerts are never auto-paged, so they are not offered. */
export const ROUTING_SOURCES: readonly string[] = [
  'datadog',
  'cloudwatch',
  'coralogix',
  'sentry',
  'alertmanager',
  'grafana',
  'github',
  'buzz',
  'remote',
  'cortex-xdr',
  'vendor-status',
  'heartbeat',
];
export const ROUTING_SEVERITIES: ReadonlyArray<{ id: RoutingSeverity; label: string }> = [
  { id: 'sev1', label: 'SEV1' },
  { id: 'sev2', label: 'SEV2' },
  { id: 'sev3', label: 'SEV3' },
  { id: 'sev4', label: 'SEV4' },
];
export const ROUTING_CATEGORIES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'security', label: 'Security' },
  { id: 'infra', label: 'Infrastructure' },
  { id: 'app', label: 'Application' },
];
export const URGENCIES: ReadonlyArray<{ id: RoutingUrgency; label: string }> = [
  { id: 'high', label: 'High: page now' },
  { id: 'low', label: 'Low: do not page' },
  { id: 'dynamic', label: 'Follow the alert severity' },
];

/** What approving auto-paging means, as the two short paragraphs the confirmation shows. */
export const AUTOPAGE_PARAGRAPHS: readonly [string, string] = [
  'Approving lets Landfall page the people in the routed policy automatically, step by step, without anyone clicking.',
  'Messages go out only when real messaging is on for this organization.',
];
export const AUTOPAGE_COPY = AUTOPAGE_PARAGRAPHS.join(' ');
export const AUTOPAGE_REAPPROVAL = 'Rules changed, approve again. Automatic paging stays off until an admin approves the new rules.';

export const sourceName = (s: string): string => alertSourceLabel(s);

export function toggleIn<T>(items: readonly T[] | undefined, value: T): T[] {
  const list = items ?? [];
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

export function blankRule(isCatchAll = false): RoutingRuleInput {
  return {
    name: isCatchAll ? 'Everything else' : '',
    enabled: true,
    conditions: {},
    action: { policy: { provider: 'native', id: '' }, urgency: 'high' },
    supportHours: null,
    ...(isCatchAll ? { isCatchAll: true } : {}),
  };
}

export function blankHours(zone: string): RoutingSupportHours {
  return { zone, windows: [{ ...blankRestriction() }], outside: 'hold' };
}

export function ruleToInput(r: RoutingRuleView): RoutingRuleInput {
  return {
    name: r.name,
    enabled: r.enabled,
    conditions: JSON.parse(JSON.stringify(r.conditions)) as RoutingConditions,
    action: { policy: { ...r.action.policy }, urgency: r.action.urgency },
    supportHours: r.supportHours ? { ...r.supportHours, windows: r.supportHours.windows.map((w) => ({ ...w, days: [...w.days] })) } : null,
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function hasConditions(c: RoutingConditions): boolean {
  return Boolean(
    c.sources?.length || c.severities?.length || c.categories?.length || c.entityIds?.length || c.states?.length || c.tags?.length,
  );
}

/** What stops a rule from being saved, in words. */
export function ruleErrors(rule: RoutingRuleInput, isCatchAll: boolean): string[] {
  const out: string[] = [];
  const name = rule.name.trim();
  if (name.length === 0) out.push('Give the rule a name.');
  if (name.length > 100) out.push('A rule name is at most 100 characters.');
  if (!isCatchAll && !hasConditions(rule.conditions)) out.push('Choose at least one condition, or the rule would match every alert.');
  (rule.conditions.tags ?? []).forEach((t, i) => {
    if (t.key.trim().length === 0) out.push(`Tag ${i + 1}: give the tag a name.`);
  });
  if (rule.action.policy.id.trim().length === 0) {
    out.push(rule.action.policy.provider === 'pagerduty' ? 'Enter the PagerDuty policy id.' : 'Choose which policy to page.');
  }
  const h = rule.supportHours;
  if (h) {
    if (!h.zone) out.push('Choose a time zone for the support hours.');
    if (h.windows.length === 0) out.push('Add at least one support-hours window, or remove the support hours.');
    h.windows.forEach((w, i) => {
      if (w.days.length === 0) out.push(`Hours window ${i + 1}: choose at least one day.`);
      if (!TIME_RE.test(w.from) || !TIME_RE.test(w.to)) out.push(`Hours window ${i + 1}: choose a start and end time.`);
      else if (w.from === w.to) out.push(`Hours window ${i + 1}: the start and end time must differ.`);
    });
  }
  return out;
}

/** Drops empty condition lists and blank tags, and hours when there are none. */
export function cleanRule(rule: RoutingRuleInput): RoutingRuleInput {
  const c = rule.conditions;
  const conditions: RoutingConditions = {};
  if (c.sources?.length) conditions.sources = c.sources;
  if (c.severities?.length) conditions.severities = c.severities;
  if (c.categories?.length) conditions.categories = c.categories;
  const ids = (c.entityIds ?? []).map((x) => x.trim()).filter(Boolean);
  if (ids.length) conditions.entityIds = ids;
  const states = (c.states ?? []).map((x) => x.trim()).filter(Boolean);
  if (states.length) conditions.states = states;
  const tags = (c.tags ?? []).filter((t) => t.key.trim()).map((t) => ({ key: t.key.trim(), value: t.value.trim() }));
  if (tags.length) conditions.tags = tags;
  return { ...rule, name: rule.name.trim(), conditions, supportHours: rule.supportHours && rule.supportHours.windows.length ? rule.supportHours : null };
}

const urgencyWord = (u: RoutingUrgency): string => (u === 'high' ? 'high urgency' : u === 'low' ? 'low urgency' : 'urgency from the alert severity');

export function policyName(rule: Pick<RoutingRuleInput, 'action'>, policies: readonly PolicyView[]): string {
  const p = rule.action.policy;
  if (p.provider === 'pagerduty') return 'a PagerDuty policy';
  if (policies.length === 0) return 'a policy';
  return policies.find((x) => x.id === p.id)?.name ?? 'a policy that was removed';
}

export function conditionSummary(c: RoutingConditions): string {
  const parts: string[] = [];
  if (c.sources?.length) parts.push(`from ${c.sources.map(sourceName).join(' or ')}`);
  if (c.severities?.length) parts.push(`severity ${c.severities.map((s) => s.toUpperCase()).join(' or ')}`);
  if (c.categories?.length) parts.push(`category ${c.categories.join(' or ')}`);
  if (c.entityIds?.length) parts.push(`about ${c.entityIds.join(' or ')}`);
  if (c.states?.length) parts.push(`state ${c.states.join(' or ')}`);
  if (c.tags?.length) parts.push(`tagged ${c.tags.map((t) => `${t.key}=${t.value}`).join(', ')}`);
  return parts.length ? `Alerts ${parts.join(', ')}` : 'Every alert no other rule matched';
}

export function hoursSummary(h: RoutingSupportHours | null): string {
  if (!h || h.windows.length === 0) return 'Any time';
  const days = (d: readonly string[]): string => WEEK_DAYS.filter((x) => d.includes(x.id)).map((x) => x.label).join(', ');
  const w = h.windows.map((x) => `${days(x.days)} ${x.from} to ${x.to}`).join('; ');
  return `${w} (${h.zone}); outside these hours ${h.outside === 'hold' ? 'the page is held until they open' : 'the next rule is tried'}`;
}

export function actionSummary(rule: Pick<RoutingRuleInput, 'action'>, policies: readonly PolicyView[]): string {
  return `Pages ${policyName(rule, policies)}, ${urgencyWord(rule.action.urgency)}`;
}

/** The dry run's answer in plain words. It follows the outcome the server decided, not just the match. */
export function testResultSentence(r: RoutingTestResult, policies: readonly PolicyView[]): string {
  if (r.outcome === 'no-match' || !r.ruleId) return 'No rule matches.';
  if (r.outcome === 'excluded') return 'This kind of alert is never paged automatically.';
  const pol = r.policy
    ? (r.policy.name ?? (r.policy.provider === 'pagerduty' ? 'a PagerDuty policy' : (policies.find((p) => p.id === r.policy?.id)?.name ?? 'a policy that was removed')))
    : 'a policy';
  const lead = `Matches '${r.ruleName ?? 'a rule'}'`;
  switch (r.outcome) {
    case 'disabled':
      return `${lead}, but automatic paging is switched off, so nobody is paged.`;
    case 'not-approved':
      return `${lead}: would page ${pol}, but automatic paging is not approved, so nobody is paged.`;
    case 'rate-limited':
      return `${lead}: would page ${pol}, but the automatic paging limit has been reached, so nobody is paged.`;
    case 'low-urgency':
      return `${lead}: low urgency, so no one is paged (${pol}).`;
    default:
      break;
  }
  if (r.hours === 'hold' || r.outcome === 'held') {
    let when = 'support hours open';
    if (r.releaseAt) {
      try {
        const opts: Intl.DateTimeFormatOptions = { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false, ...(r.zone ? { timeZone: r.zone } : {}) };
        when = `${new Intl.DateTimeFormat('en-GB', opts).format(new Date(r.releaseAt))}${r.zone ? ` ${r.zone}` : ''}`;
      } catch {
        when = 'support hours open';
      }
    }
    return `${lead}, but it is outside support hours: held until ${when}.`;
  }
  if (r.hours === 'skip') return `${lead}, but it is outside support hours: this rule is skipped and the next one is tried.`;
  if (r.effectiveUrgency === 'low') return `${lead}: low urgency, so no one is paged (${pol}).`;
  return `${lead}: pages ${pol} now.`;
}

export function approvalLine(a: AutoPageApprovalView): string {
  if (a.valid) return a.decidedByName ? `Automatic paging is approved for these rules (by ${a.decidedByName}).` : 'Automatic paging is approved for these rules.';
  if (a.needsReapproval) return AUTOPAGE_REAPPROVAL;
  if (a.status === 'revoked') return 'The approval was revoked, so rules never page anyone automatically.';
  return 'Automatic paging has not been approved, so rules never page anyone automatically.';
}
