// model.ts — pure helpers behind the On-call tab (specs/20261017-130858-native-oncall).
// No React and no network, so the rules the editors enforce are testable as plain data.
import type {
  LayerInput,
  OnCallSourceView,
  PolicyInput,
  PolicyStep,
  RestrictionWindow,
  StandingApprovalView,
  WeekDay,
} from '../../api/nativeOnCall';
import { utcIsoToZonedLocal, zonedLocalToUtcIso } from './zones';

export const WEEK_DAYS: ReadonlyArray<{ id: WeekDay; label: string }> = [
  { id: 'mon', label: 'Mon' },
  { id: 'tue', label: 'Tue' },
  { id: 'wed', label: 'Wed' },
  { id: 'thu', label: 'Thu' },
  { id: 'fri', label: 'Fri' },
  { id: 'sat', label: 'Sat' },
  { id: 'sun', label: 'Sun' },
];

export const MAX_LAYER_MEMBERS = 50;
export const MAX_RESTRICTIONS = 14;
export const MAX_OVERRIDE_DAYS = 31;
export const MAX_POLICY_STEPS = 10;
export const MAX_STEP_TARGETS = 10;

// specs/20261018-ui-overhaul (T059): each consequence is one short line, shown beside
// the action it belongs to (a Notice). The explanations that used to be paragraphs are
// InfoTips in the components.
export const SAVE_WARNING = 'Saving can change who is on call right now.';
export const TIME_ZONE_NOTE = 'Changing the time zone moves every shift boundary.';
export const RULE_SAVE_NOTE = 'Saving a rule pauses auto-paging until re-approved.';

/** Move one item up or down; out-of-range moves return the list unchanged. */
export function moveItem<T>(items: readonly T[], index: number, direction: -1 | 1): T[] {
  const to = index + direction;
  if (index < 0 || index >= items.length || to < 0 || to >= items.length) return [...items];
  const next = [...items];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

export function removeAt<T>(items: readonly T[], index: number): T[] {
  return items.filter((_, i) => i !== index);
}

export function replaceAt<T>(items: readonly T[], index: number, value: T): T[] {
  return items.map((it, i) => (i === index ? value : it));
}

/** A new layer: weekly shifts handing off at 09:00, starting today in the schedule zone. */
export function blankLayer(zone: string, nowMs: number, number: number): LayerInput {
  const today = utcIsoToZonedLocal(new Date(nowMs).toISOString(), zone)?.slice(0, 10) ?? '2026-01-01';
  return {
    name: `Layer ${number}`,
    startsAtLocal: `${today}T00:00`,
    endsAtLocal: null,
    shift: { kind: 'weekly' },
    handoffTime: '09:00',
    memberUserIds: [],
    restrictions: [],
  };
}

export function blankRestriction(): RestrictionWindow {
  return { days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '09:00', to: '17:00' };
}

export function toggleDay(days: readonly WeekDay[], day: WeekDay): WeekDay[] {
  const has = days.includes(day);
  const next = has ? days.filter((d) => d !== day) : [...days, day];
  return WEEK_DAYS.map((d) => d.id).filter((d) => next.includes(d));
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const LOCAL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** What stops a layer from being saved, in words. Empty when it can be. */
export function layerErrors(layer: LayerInput): string[] {
  const out: string[] = [];
  if (layer.name.trim().length === 0) out.push('Give the layer a name.');
  if (!LOCAL_RE.test(layer.startsAtLocal)) out.push('Choose when the layer starts.');
  if (layer.endsAtLocal && !LOCAL_RE.test(layer.endsAtLocal)) out.push('The end is not a valid date and time.');
  if (layer.endsAtLocal && LOCAL_RE.test(layer.endsAtLocal) && LOCAL_RE.test(layer.startsAtLocal) && layer.endsAtLocal <= layer.startsAtLocal) {
    out.push('The end must be after the start.');
  }
  if (layer.shift.kind === 'hours') {
    const h = layer.shift.hours;
    if (!Number.isInteger(h) || (h as number) < 1 || (h as number) > 336) out.push('Shift length must be a whole number of hours from 1 to 336.');
  }
  if (!TIME_RE.test(layer.handoffTime)) out.push('Choose a handoff time.');
  if (layer.memberUserIds.length === 0) out.push('Add at least one person to the rotation.');
  if (layer.memberUserIds.length > MAX_LAYER_MEMBERS) out.push(`A layer holds at most ${MAX_LAYER_MEMBERS} people.`);
  if (layer.restrictions.length > MAX_RESTRICTIONS) out.push(`A layer holds at most ${MAX_RESTRICTIONS} restrictions.`);
  layer.restrictions.forEach((r, i) => {
    if (r.days.length === 0) out.push(`Restriction ${i + 1}: choose at least one day.`);
    if (!TIME_RE.test(r.from) || !TIME_RE.test(r.to)) out.push(`Restriction ${i + 1}: choose a start and end time.`);
    else if (r.from === r.to) out.push(`Restriction ${i + 1}: the start and end time must differ.`);
  });
  return out;
}

/** Every reason the whole set cannot be saved, prefixed with the layer it came from. */
export function allLayerErrors(layers: readonly LayerInput[]): string[] {
  return layers.flatMap((l, i) => layerErrors(l).map((e) => `${l.name.trim() || `Layer ${i + 1}`}: ${e}`));
}

/** Drops fields the server does not take: an empty end, hours on a non-hours shift. */
export function cleanLayer(layer: LayerInput): LayerInput {
  const { endsAtLocal, shift, ...rest } = layer;
  return {
    ...rest,
    ...(endsAtLocal ? { endsAtLocal } : {}),
    shift: shift.kind === 'hours' ? { kind: 'hours', hours: shift.hours } : { kind: shift.kind },
  };
}

export type OverrideWindow = { ok: true; startsAt: string; endsAt: string } | { ok: false; error: string };

/** Times typed on the schedule's wall clock become UTC instants for the server. */
export function buildOverrideWindow(startLocal: string, endLocal: string, zone: string): OverrideWindow {
  const startsAt = zonedLocalToUtcIso(startLocal, zone);
  const endsAt = zonedLocalToUtcIso(endLocal, zone);
  if (!startsAt || !endsAt) return { ok: false, error: 'Choose a start and an end.' };
  const ms = Date.parse(endsAt) - Date.parse(startsAt);
  if (ms <= 0) return { ok: false, error: 'The end must be after the start.' };
  if (ms > MAX_OVERRIDE_DAYS * 86400000) return { ok: false, error: `An override can cover at most ${MAX_OVERRIDE_DAYS} days.` };
  return { ok: true, startsAt, endsAt };
}

export function blankStep(): PolicyStep {
  return { targets: [], waitMinutes: 5 };
}

export function blankPolicy(): PolicyInput {
  return { name: '', steps: [blankStep()], repeat: 0 };
}

export function policyErrors(policy: PolicyInput): string[] {
  const out: string[] = [];
  if (policy.name.trim().length === 0) out.push('Give the policy a name.');
  if (policy.steps.length === 0) out.push('Add at least one step.');
  if (policy.steps.length > MAX_POLICY_STEPS) out.push(`A policy holds at most ${MAX_POLICY_STEPS} steps.`);
  policy.steps.forEach((s, i) => {
    if (s.targets.length === 0) out.push(`Step ${i + 1}: choose who to page.`);
    if (s.targets.length > MAX_STEP_TARGETS) out.push(`Step ${i + 1}: at most ${MAX_STEP_TARGETS} targets.`);
    if (!Number.isInteger(s.waitMinutes) || s.waitMinutes < 1 || s.waitMinutes > 60) out.push(`Step ${i + 1}: wait from 1 to 60 minutes.`);
  });
  if (!Number.isInteger(policy.repeat) || policy.repeat < 0 || policy.repeat > 5) out.push('Repeat from 0 to 5 times.');
  return out;
}

/** The standing approval, in one short line a person can act on. */
export function approvalSentence(a: StandingApprovalView): string {
  if (a.valid) return `Auto-escalation on: approved by ${a.approvedByName}.`;
  switch (a.reason) {
    case 'approval-version-mismatch':
      return 'Auto-escalation off: the setup changed, so it needs approval again.';
    case 'approval-revoked':
      return 'Auto-escalation off: approval revoked.';
    default:
      return 'Auto-escalation off: not approved.';
  }
}

export const REAPPROVAL_NOTE =
  'Changing the source or the default policy ends the current approval. Auto-escalation stays paused until an admin approves again.';

/** Raw provider id to the name a person knows. */
export function providerDisplayName(id: string): string {
  const key = id.trim().toLowerCase();
  if (key === 'pagerduty') return 'PagerDuty';
  if (key === 'opsgenie') return 'Opsgenie';
  if (key === 'memory') return 'In-memory (test)';
  return key
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

/** The label on the source chip: where on-call comes from, in a few words. */
export function sourceChipLabel(s: OnCallSourceView | undefined): string {
  if (!s) return 'Source';
  if (s.source === 'landfall') return 'Source: Landfall schedules';
  return s.derivedProvider ? `Source: ${providerDisplayName(s.derivedProvider)}` : 'Source: connected provider';
}

export type OnCallTabId = 'schedules' | 'escalation' | 'routing';

/** The tabs a viewer gets. Members see the schedules, and the rules read-only once there are any. */
export function visibleOnCallTabs(isAdmin: boolean, hasRules: boolean): Array<{ id: OnCallTabId; label: string }> {
  const all: Array<{ id: OnCallTabId; label: string }> = [
    { id: 'schedules', label: 'Schedules' },
    { id: 'escalation', label: 'Escalation' },
    { id: 'routing', label: 'Routing' },
  ];
  return all.filter((t) => (t.id === 'schedules' ? true : t.id === 'escalation' ? isAdmin : isAdmin || hasRules));
}

/** The tab named by the `oncall` query value, falling back to the first one the viewer has. */
export function parseOnCallTab(raw: string | undefined, available: ReadonlyArray<{ id: OnCallTabId }>): OnCallTabId {
  const hit = available.find((t) => t.id === raw);
  return hit ? hit.id : (available[0]?.id ?? 'schedules');
}
