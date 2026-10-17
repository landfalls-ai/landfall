// routing.ts — PURE evaluation of an organization's routing rules against one
// alert (specs/20261017-oncall-routing-autopage, research R6/R7, senior design
// review). No I/O and no clock: the instant is an argument, so the reactor, the
// backstop and "Test rules" reach the same answer for the same input.
//
//   * Rules are tried in order and the first match wins. Disabled rules are
//     skipped. The catch-all, when there is one, is tried last whatever its
//     position says.
//   * A rule matches when every condition it lists matches; within one
//     condition, any listed value matches.
//   * Support hours are read in the rule's own zone (luxon, so DST is the
//     zone's), and a window whose `from` is later than its `to` wraps past
//     midnight into the next day. Outside them a rule either holds the page
//     until the next window opens, or is skipped so evaluation continues.
//   * Dynamic urgency is high when the alert's severity is sev1 or sev2, or its
//     state is alarm or critical; otherwise low. It is decided once, at open.
import { DateTime } from 'luxon';

export type RoutingUrgency = 'high' | 'low' | 'dynamic';
export type RoutingWeekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface RoutingRuleConditions {
  sources?: string[];
  severities?: string[];
  categories?: string[];
  entityIds?: string[];
  states?: string[];
  /** A tag condition with an empty value matches any value of that key. */
  tags?: Array<{ key: string; value: string }>;
}

export interface RoutingSupportHoursSpec {
  zone: string;
  windows: Array<{ days: RoutingWeekday[]; from: string; to: string }>;
  outside: 'hold' | 'skip';
}

export interface RoutingRuleSpec {
  id: string;
  name: string;
  enabled: boolean;
  isCatchAll: boolean;
  conditions: RoutingRuleConditions;
  action: { policy: { provider: 'native' | 'pagerduty'; id: string }; urgency: RoutingUrgency };
  supportHours: RoutingSupportHoursSpec | null;
}

/** What routing reads about one alert: the seq-0 `incident.triggered` facts. */
export interface RoutingAlertFacts {
  source: string;
  severity?: string;
  category?: string;
  entityId?: string;
  state?: string;
  tags?: Record<string, string>;
}

export interface RoutingEvaluation {
  /** The matching rule, or null when nothing matched. */
  rule: RoutingRuleSpec | null;
  urgency?: RoutingUrgency;
  /** `dynamic` resolved against the alert. */
  effectiveUrgency?: 'high' | 'low';
  /** `none`: the rule has no support hours (or nothing matched). */
  hours: 'open' | 'hold' | 'skip' | 'none';
  /** For `hold`: the instant the next window opens, and the zone it is read in. */
  releaseAt?: string;
  zone?: string;
}

const WEEKDAYS: RoutingWeekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const norm = (s: string | undefined): string => (s ?? '').trim().toLowerCase();

function anyOf(list: string[] | undefined, value: string | undefined): boolean {
  if (!list?.length) return true;
  const v = norm(value);
  return v.length > 0 && list.some((x) => norm(x) === v);
}

function tagsMatch(conditions: RoutingRuleConditions['tags'], tags: Record<string, string> | undefined): boolean {
  if (!conditions?.length) return true;
  const have = new Map(Object.entries(tags ?? {}).map(([k, v]) => [norm(k), norm(v)]));
  return conditions.some((c) => {
    const key = norm(c.key);
    if (!have.has(key)) return false;
    return norm(c.value) === '' || have.get(key) === norm(c.value);
  });
}

/** Whether `rule`'s conditions match the alert (support hours aside). A
 * catch-all matches everything. */
export function routingRuleMatches(rule: RoutingRuleSpec, facts: RoutingAlertFacts): boolean {
  if (rule.isCatchAll) return true;
  const c = rule.conditions ?? {};
  return (
    anyOf(c.sources, facts.source) &&
    anyOf(c.severities, facts.severity) &&
    anyOf(c.categories, facts.category) &&
    anyOf(c.entityIds, facts.entityId) &&
    anyOf(c.states, facts.state) &&
    tagsMatch(c.tags, facts.tags)
  );
}

/** Dynamic urgency (US4): high for sev1/sev2 or an alarm/critical state. */
export function resolveUrgency(urgency: RoutingUrgency, facts: RoutingAlertFacts): 'high' | 'low' {
  if (urgency !== 'dynamic') return urgency;
  const sev = norm(facts.severity);
  const state = norm(facts.state);
  return sev === 'sev1' || sev === 'sev2' || state === 'alarm' || state === 'critical' ? 'high' : 'low';
}

const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Whether `atIso` falls inside any of the hours' windows, in their zone. */
export function withinSupportHours(hours: RoutingSupportHoursSpec, atIso: string): boolean {
  const at = DateTime.fromISO(atIso, { zone: hours.zone });
  if (!at.isValid) return false;
  const day = WEEKDAYS[at.weekday - 1];
  const prev = WEEKDAYS[(at.weekday + 5) % 7];
  const minute = at.hour * 60 + at.minute;
  return hours.windows.some((w) => {
    const from = minutesOf(w.from);
    const to = minutesOf(w.to);
    if (from < to) return w.days.includes(day) && minute >= from && minute < to;
    // Wraps past midnight: the evening of a listed day, or the early morning after one.
    return (w.days.includes(day) && minute >= from) || (w.days.includes(prev) && minute < to);
  });
}

/** The next instant after `atIso` at which a window opens, or undefined when
 * no window opens within eight days (an empty set of windows). */
export function nextSupportWindowOpening(hours: RoutingSupportHoursSpec, atIso: string): string | undefined {
  const at = DateTime.fromISO(atIso, { zone: hours.zone });
  if (!at.isValid) return undefined;
  let best: DateTime | undefined;
  for (let offset = 0; offset <= 8; offset++) {
    const date = at.startOf('day').plus({ days: offset });
    const day = WEEKDAYS[date.weekday - 1];
    for (const w of hours.windows) {
      if (!w.days.includes(day)) continue;
      const [h, m] = w.from.split(':').map(Number);
      // luxon moves a wall time that does not exist (a spring-forward gap) to
      // the next valid instant, which is the zone's own reading of "08:00".
      const opening = date.set({ hour: h, minute: m, second: 0, millisecond: 0 });
      if (opening <= at) continue;
      if (!best || opening < best) best = opening;
    }
    if (best) break;
  }
  return best?.toUTC().toISO() ?? undefined;
}

/**
 * Evaluate `rules` (in order) against one alert at `atIso`. The first enabled
 * rule that matches decides; a rule outside its hours either holds (decides,
 * with the release time) or is skipped. The catch-all is tried last.
 */
export function evaluateRouting(rules: readonly RoutingRuleSpec[], facts: RoutingAlertFacts, atIso: string): RoutingEvaluation {
  const enabled = rules.filter((r) => r.enabled);
  const ordered = [...enabled.filter((r) => !r.isCatchAll), ...enabled.filter((r) => r.isCatchAll)];
  for (const rule of ordered) {
    if (!routingRuleMatches(rule, facts)) continue;
    const decided = { rule, urgency: rule.action.urgency, effectiveUrgency: resolveUrgency(rule.action.urgency, facts) };
    if (!rule.supportHours) return { ...decided, hours: 'none' };
    if (withinSupportHours(rule.supportHours, atIso)) return { ...decided, hours: 'open', zone: rule.supportHours.zone };
    if (rule.supportHours.outside === 'skip') continue;
    const releaseAt = nextSupportWindowOpening(rule.supportHours, atIso);
    return { ...decided, hours: 'hold', zone: rule.supportHours.zone, ...(releaseAt ? { releaseAt } : {}) };
  }
  return { rule: null, hours: 'none' };
}

/**
 * The canonical text an auto-page approval is versioned by (data-model.md):
 * the ordered ENABLED rules (catch-all, conditions, action, hours; not names)
 * and, for every policy they route to, its fingerprint (a native policy's
 * content hash; a PagerDuty policy contributes its id only, review 14). The
 * caller hashes it. Values inside a condition are sorted, since their order
 * means nothing.
 */
export function routingRulesCanonical(rules: readonly RoutingRuleSpec[], policyFingerprints: Readonly<Record<string, string>>): string {
  const sortList = (l: string[] | undefined) => (l ? [...l].map((x) => x.trim()).sort() : null);
  const enabled = rules.filter((r) => r.enabled);
  const ordered = [...enabled.filter((r) => !r.isCatchAll), ...enabled.filter((r) => r.isCatchAll)];
  const body = ordered.map((r) => ({
    id: r.id,
    catchAll: r.isCatchAll,
    conditions: r.isCatchAll
      ? null
      : {
          sources: sortList(r.conditions.sources),
          severities: sortList(r.conditions.severities),
          categories: sortList(r.conditions.categories),
          entityIds: sortList(r.conditions.entityIds),
          states: sortList(r.conditions.states),
          tags: r.conditions.tags ? r.conditions.tags.map((t) => `${norm(t.key)}=${t.value.trim()}`).sort() : null,
        },
    action: { provider: r.action.policy.provider, policy: r.action.policy.id, urgency: r.action.urgency },
    hours: r.supportHours
      ? { zone: r.supportHours.zone, outside: r.supportHours.outside, windows: r.supportHours.windows.map((w) => `${[...w.days].sort().join(',')}@${w.from}-${w.to}`) }
      : null,
  }));
  const policies = routedPolicyKeys(ordered).map((key) => [key, policyFingerprints[key] ?? '']);
  return JSON.stringify({ rules: body, policies });
}

/** `provider:id` of every policy the enabled rules route to, sorted, once each. */
export function routedPolicyKeys(rules: readonly RoutingRuleSpec[]): string[] {
  return [...new Set(rules.filter((r) => r.enabled).map((r) => `${r.action.policy.provider}:${r.action.policy.id}`))].sort();
}

/**
 * Sources routing never pages for (research R3, review 12): PagerDuty and
 * Opsgenie already page their own people, and the human-declared ones (a
 * manual declaration, an edge investigation, a vendor-status declaration, a
 * heartbeat and a Buzz reaction) were raised by a person who can page by hand.
 */
export const ROUTING_EXCLUDED_SOURCES = ['pagerduty', 'opsgenie', 'manual', 'edge-investigation', 'vendor-status', 'heartbeat', 'buzz'] as const;

export function isRoutingExcludedSource(source: string): boolean {
  return (ROUTING_EXCLUDED_SOURCES as readonly string[]).includes(source);
}

/** Every outcome a routing decision records (FR-007). */
export type RoutingOutcome = 'paged' | 'held' | 'low-urgency' | 'not-approved' | 'rate-limited' | 'no-match' | 'excluded' | 'failed' | 'disabled';

/**
 * The outcome of one evaluation BEFORE the per-organization cap, which only the
 * claim transaction can count (review 5). In order: an excluded incident, the
 * platform off switch, no rule, low urgency, no valid approval, a hold outside
 * support hours, and otherwise a page. `paged` here means "page, if the cap
 * allows".
 */
export function decideRoutingOutcome(input: {
  autoPageEnabled: boolean;
  excludedReason?: string;
  evaluation: RoutingEvaluation;
  approved: boolean;
}): { outcome: Exclude<RoutingOutcome, 'rate-limited' | 'failed'>; reason?: string } {
  if (input.excludedReason) return { outcome: 'excluded', reason: input.excludedReason };
  if (!input.autoPageEnabled) return { outcome: 'disabled', reason: 'auto-page-disabled' };
  const ev = input.evaluation;
  if (!ev.rule) return { outcome: 'no-match' };
  if (ev.effectiveUrgency === 'low') return { outcome: 'low-urgency' };
  if (!input.approved) return { outcome: 'not-approved' };
  if (ev.hours === 'hold') return { outcome: 'held' };
  return { outcome: 'paged' };
}
