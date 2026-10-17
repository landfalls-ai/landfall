// nativeOnCall.ts — specs/20261017-130858-native-oncall (contracts/http.md).
// Browser-side mirror of the native on-call routes (this lib cannot import
// `@landfall/contracts`). User ids are sent to pick people and are never
// rendered: the views carry `displayName`.
import { fetchJson, fetchVoid, orgPath } from '@landfall/warroom-ui';

export type WeekDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type ShiftKind = 'daily' | 'weekly' | 'hours';

export interface OnCallPerson {
  userId: string;
  displayName: string;
  /** ISO instant the shift ends. */
  until: string;
}

export interface ScheduleSummary {
  id: string;
  name: string;
  timeZone: string;
  now: OnCallPerson | null;
  next: OnCallPerson | null;
  gapNow: boolean;
}

export interface RestrictionWindow {
  days: WeekDay[];
  /** HH:mm in the schedule zone. */
  from: string;
  to: string;
}

export interface LayerInput {
  /** Existing layers keep their id; a new row has none. */
  id?: string;
  name: string;
  /** `YYYY-MM-DDTHH:mm` in the schedule zone. */
  startsAtLocal: string;
  endsAtLocal?: string | null;
  shift: { kind: ShiftKind; hours?: number };
  /** `HH:mm` in the schedule zone. */
  handoffTime: string;
  memberUserIds: string[];
  restrictions: RestrictionWindow[];
}

export interface LayerView extends LayerInput {
  id: string;
}

export interface OverrideView {
  id: string;
  userId: string;
  displayName: string;
  startsAt: string;
  endsAt: string;
  /** True when the signed-in person created it (they may remove it). */
  mine?: boolean;
}

export interface ScheduleDetail {
  id: string;
  name: string;
  timeZone: string;
  layers: LayerView[];
  overrides: OverrideView[];
  memberIssues: Array<{ userId: string; reason: 'not-a-member' }>;
}

export interface ShiftSegment {
  start: string;
  end: string;
  userId: string | null;
  displayName: string | null;
  source: 'layer' | 'override' | 'gap';
}

export interface ShiftsView {
  timeZone: string;
  segments: ShiftSegment[];
}

export interface TimelineSeg {
  start: string;
  end: string;
  userId: string | null;
  displayName: string | null;
  source: 'layer' | 'override' | 'gap';
}

export interface TimelineView {
  timeZone: string;
  from: string;
  to: string;
  /** What actually rings: merged, gaps included. */
  final: TimelineSeg[];
  /** Each layer's own rotation, highest precedence first. */
  layers: Array<{ id: string; name: string; segments: TimelineSeg[] }>;
  overrides: TimelineSeg[];
}

export interface PolicyTarget {
  kind: 'schedule' | 'user';
  id: string;
}
export interface PolicyStep {
  targets: PolicyTarget[];
  waitMinutes: number;
}
export interface PolicyInput {
  name: string;
  steps: PolicyStep[];
  repeat: number;
}
export interface PolicyView extends PolicyInput {
  id: string;
}

export type OnCallSourceKind = 'derived' | 'landfall';
export interface OnCallSourceView {
  source: OnCallSourceKind;
  defaultPolicyId: string | null;
  complete: boolean;
  derivedProvider: string | null;
}

export type StandingApprovalView = (
  | { valid: true; version: string; approvedByUserId: string; approvedByName: string; approvedAt: string }
  | { valid: false; reason: 'no-approval' | 'approval-revoked' | 'approval-version-mismatch' }
) & {
  history?: Array<{ action: 'granted' | 'revoked'; policyVersion: string; actorName: string; at: string }>;
};

const base = (slug: string): string => `${orgPath(slug)}/oncall/native`;
const seg = encodeURIComponent;

export async function listSchedules(slug: string): Promise<ScheduleSummary[]> {
  const res = await fetchJson<{ items: ScheduleSummary[] }>(`${base(slug)}/schedules`);
  return res.items;
}
export async function createSchedule(slug: string, input: { name: string; timeZone: string }): Promise<ScheduleSummary> {
  return fetchJson(`${base(slug)}/schedules`, { method: 'POST', body: input });
}
export async function getSchedule(slug: string, scheduleId: string): Promise<ScheduleDetail> {
  return fetchJson(`${base(slug)}/schedules/${seg(scheduleId)}`);
}
export async function updateSchedule(
  slug: string,
  scheduleId: string,
  patch: { name?: string; timeZone?: string },
): Promise<ScheduleSummary> {
  return fetchJson(`${base(slug)}/schedules/${seg(scheduleId)}`, { method: 'PATCH', body: patch });
}
/** 204, or 409 `{reason: 'in-use', policyIds}` which surfaces as an error. */
export async function archiveSchedule(slug: string, scheduleId: string): Promise<void> {
  return fetchVoid(`${base(slug)}/schedules/${seg(scheduleId)}/archive`, { method: 'POST' });
}
/** The whole ordered set; the first layer has the highest precedence. */
export async function saveLayers(slug: string, scheduleId: string, layers: LayerInput[]): Promise<ScheduleDetail> {
  return fetchJson(`${base(slug)}/schedules/${seg(scheduleId)}/layers`, { method: 'PUT', body: { layers } });
}
export async function getShifts(slug: string, scheduleId: string, from: string, to: string): Promise<ShiftsView> {
  const q = `from=${seg(from)}&to=${seg(to)}`;
  return fetchJson(`${base(slug)}/schedules/${seg(scheduleId)}/shifts?${q}`);
}
/** The schedule as a calendar: final answer, each layer, overrides. At most 31 days. */
export async function getTimeline(slug: string, scheduleId: string, from: string, to: string): Promise<TimelineView> {
  const q = `from=${seg(from)}&to=${seg(to)}`;
  return fetchJson(`${base(slug)}/schedules/${seg(scheduleId)}/timeline?${q}`);
}
export async function createOverride(
  slug: string,
  scheduleId: string,
  input: { userId: string; startsAt: string; endsAt: string },
): Promise<OverrideView> {
  return fetchJson(`${base(slug)}/schedules/${seg(scheduleId)}/overrides`, { method: 'POST', body: input });
}
export async function deleteOverride(slug: string, scheduleId: string, overrideId: string): Promise<void> {
  return fetchVoid(`${base(slug)}/schedules/${seg(scheduleId)}/overrides/${seg(overrideId)}`, { method: 'DELETE' });
}

export async function listPolicies(slug: string): Promise<PolicyView[]> {
  const res = await fetchJson<{ items: PolicyView[] }>(`${base(slug)}/policies`);
  return res.items;
}
export async function createPolicy(slug: string, input: PolicyInput): Promise<PolicyView> {
  return fetchJson(`${base(slug)}/policies`, { method: 'POST', body: input });
}
export async function updatePolicy(slug: string, policyId: string, patch: Partial<PolicyInput>): Promise<PolicyView> {
  return fetchJson(`${base(slug)}/policies/${seg(policyId)}`, { method: 'PATCH', body: patch });
}
/** 204, or 409 `{reason: 'is-default'}` which surfaces as an error. */
export async function archivePolicy(slug: string, policyId: string): Promise<void> {
  return fetchVoid(`${base(slug)}/policies/${seg(policyId)}/archive`, { method: 'POST' });
}

export async function getOnCallSource(slug: string): Promise<OnCallSourceView> {
  return fetchJson(`${base(slug)}/source`);
}
export async function setOnCallSource(
  slug: string,
  input: { source: OnCallSourceKind; defaultPolicyId?: string | null },
): Promise<OnCallSourceView> {
  return fetchJson(`${base(slug)}/source`, { method: 'PUT', body: input });
}

// The standing approval of automatic escalation (feature 056). Editing the
// default policy or switching the source invalidates it until an admin grants
// it again.
const approvalPath = (slug: string): string => `${orgPath(slug)}/oncall/escalation-approval`;
export async function getEscalationApproval(slug: string): Promise<StandingApprovalView> {
  return fetchJson(approvalPath(slug));
}
export async function grantEscalationApproval(slug: string): Promise<StandingApprovalView> {
  return fetchJson(approvalPath(slug), { method: 'POST' });
}
export async function revokeEscalationApproval(slug: string): Promise<StandingApprovalView> {
  return fetchJson(approvalPath(slug), { method: 'DELETE' });
}

// ---- Routing rules and automatic paging (specs/20261017-oncall-routing-autopage) ----
// Routes under `/o/:slug/oncall/native/routing/*`. An admin writes; a member reads.
export type RoutingSeverity = 'sev1' | 'sev2' | 'sev3' | 'sev4';
export type RoutingUrgency = 'high' | 'low' | 'dynamic';
export type RoutingProvider = 'native' | 'pagerduty';
export type OutsideHours = 'hold' | 'skip';

export interface RoutingConditions {
  sources?: string[];
  severities?: RoutingSeverity[];
  categories?: string[];
  entityIds?: string[];
  states?: string[];
  tags?: Array<{ key: string; value: string }>;
}
export interface RoutingAction {
  policy: { provider: RoutingProvider; id: string };
  urgency: RoutingUrgency;
}
export interface RoutingSupportHours {
  zone: string;
  windows: RestrictionWindow[];
  outside: OutsideHours;
}
export interface RoutingRuleInput {
  /** Create only: the one rule that matches everything, always last. */
  isCatchAll?: boolean;
  name: string;
  enabled: boolean;
  conditions: RoutingConditions;
  action: RoutingAction;
  supportHours: RoutingSupportHours | null;
}
export interface RoutingRuleView extends RoutingRuleInput {
  id: string;
  position: number;
  isCatchAll: boolean;
}

export interface RoutingTestAlert {
  source: string;
  severity?: RoutingSeverity;
  category?: string;
  entityId?: string;
  state?: string;
  tags?: Record<string, string>;
  /** ISO instant to evaluate support hours at; now when absent. */
  at?: string;
}
export type RoutingTestOutcome = 'paged' | 'held' | 'low-urgency' | 'not-approved' | 'rate-limited' | 'no-match' | 'excluded' | 'failed' | 'disabled';
export interface RoutingTestResult {
  ruleId: string | null;
  ruleName?: string;
  policy?: { provider: RoutingProvider; id: string; name?: string };
  urgency?: RoutingUrgency;
  effectiveUrgency?: 'high' | 'low';
  hours: 'open' | 'hold' | 'skip' | 'none';
  /** When hours is `hold`: the instant the page would go out, and the zone it is read in. */
  releaseAt?: string;
  zone?: string;
  outcome: RoutingTestOutcome;
}

export interface AutoPageApprovalView {
  valid: boolean;
  status: 'granted' | 'revoked' | 'none';
  needsReapproval: boolean;
  /** The approving admin's display name, never an id. */
  decidedByName?: string;
  decidedAt?: string;
}

const routing = (slug: string): string => `${base(slug)}/routing`;

export async function listRoutingRules(slug: string): Promise<RoutingRuleView[]> {
  const res = await fetchJson<{ items: RoutingRuleView[] }>(`${routing(slug)}/rules`);
  return res.items;
}
export async function createRoutingRule(slug: string, input: RoutingRuleInput): Promise<RoutingRuleView> {
  return fetchJson(`${routing(slug)}/rules`, { method: 'POST', body: input });
}
export async function updateRoutingRule(slug: string, ruleId: string, patch: Partial<RoutingRuleInput>): Promise<RoutingRuleView> {
  return fetchJson(`${routing(slug)}/rules/${seg(ruleId)}`, { method: 'PATCH', body: patch });
}
export async function deleteRoutingRule(slug: string, ruleId: string): Promise<void> {
  return fetchVoid(`${routing(slug)}/rules/${seg(ruleId)}`, { method: 'DELETE' });
}
/** The whole order of the non-catch-all rules; the catch-all stays last. */
export async function reorderRoutingRules(slug: string, ids: string[]): Promise<RoutingRuleView[]> {
  const res = await fetchJson<{ items: RoutingRuleView[] }>(`${routing(slug)}/rules/order`, { method: 'PUT', body: { ids } });
  return res.items;
}
/** A dry run: which rule a sample alert would match. Changes nothing and pages no one. */
export async function testRouting(slug: string, alert: RoutingTestAlert): Promise<RoutingTestResult> {
  return fetchJson(`${routing(slug)}/test`, { method: 'POST', body: { alert } });
}
export async function getAutoPageApproval(slug: string): Promise<AutoPageApprovalView> {
  return fetchJson(`${routing(slug)}/approval`);
}
export async function grantAutoPageApproval(slug: string): Promise<AutoPageApprovalView> {
  return fetchJson(`${routing(slug)}/approval`, { method: 'POST' });
}
export async function revokeAutoPageApproval(slug: string): Promise<AutoPageApprovalView> {
  return fetchJson(`${routing(slug)}/approval`, { method: 'DELETE' });
}
