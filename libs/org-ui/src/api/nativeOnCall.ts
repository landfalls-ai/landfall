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
