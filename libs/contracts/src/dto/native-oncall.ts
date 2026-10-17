// native-oncall.ts — request bodies for Landfall's own on-call
// (specs/20261017-130858-native-oncall, contracts/http.md, data-model.md).
// The bounds are the data model's, enforced here before a row is written.
// Time zones are checked against `Intl.supportedValuesOf('timeZone')` (plus
// `UTC`, which some runtimes leave out of that list).
import { z } from 'zod';

export const NATIVE_ONCALL_LIMITS = {
  nameMax: 100,
  layersMax: 10,
  membersMax: 50,
  restrictionsMax: 14,
  stepsMax: 10,
  targetsMax: 10,
  waitMinutesMin: 1,
  waitMinutesMax: 60,
  repeatMax: 5,
  shiftHoursMax: 336,
  overrideMaxDays: 31,
} as const;

let zoneCache: Set<string> | undefined;
/** Whether `zone` is a time zone this runtime knows. */
export function isSupportedTimeZone(zone: string): boolean {
  if (zone === 'UTC') return true;
  if (!zoneCache) {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    zoneCache = new Set(typeof intl.supportedValuesOf === 'function' ? intl.supportedValuesOf('timeZone') : []);
  }
  return zoneCache.has(zone);
}

const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(NATIVE_ONCALL_LIMITS.nameMax);
const timeZone = z.string().refine(isSupportedTimeZone, { message: 'unknown time zone' });
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:mm');
const localDateTime = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/, 'expected YYYY-MM-DDTHH:mm');
const instant = z.string().refine((s) => Number.isFinite(Date.parse(s)), { message: 'expected an ISO instant' });

export const NativeWeekdaySchema = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);

export const NativeRestrictionSchema = z
  .object({ days: z.array(NativeWeekdaySchema).min(1).max(7), from: hhmm, to: hhmm })
  .strict();

export const NativeShiftSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('daily') }).strict(),
  z.object({ kind: z.literal('weekly') }).strict(),
  z.object({ kind: z.literal('hours'), hours: z.number().int().min(1).max(NATIVE_ONCALL_LIMITS.shiftHoursMax) }).strict(),
]);

export const NativeLayerInputSchema = z
  .object({
    /** An existing layer keeps its id; a new one has none (review #7). */
    id: uuid.optional(),
    name,
    startsAtLocal: localDateTime,
    endsAtLocal: localDateTime.nullable().optional(),
    shift: NativeShiftSchema,
    handoffTime: hhmm,
    memberUserIds: z.array(uuid).max(NATIVE_ONCALL_LIMITS.membersMax),
    restrictions: z.array(NativeRestrictionSchema).max(NATIVE_ONCALL_LIMITS.restrictionsMax).default([]),
  })
  .strict()
  .refine((l) => !l.endsAtLocal || l.endsAtLocal > l.startsAtLocal, { message: 'endsAtLocal must be after startsAtLocal', path: ['endsAtLocal'] });
export type NativeLayerInput = z.infer<typeof NativeLayerInputSchema>;

export const NativeScheduleCreateSchema = z.object({ name, timeZone }).strict();
export type NativeScheduleCreate = z.infer<typeof NativeScheduleCreateSchema>;

export const NativeSchedulePatchSchema = z
  .object({ name: name.optional(), timeZone: timeZone.optional() })
  .strict()
  .refine((p) => p.name !== undefined || p.timeZone !== undefined, { message: 'nothing to change' });
export type NativeSchedulePatch = z.infer<typeof NativeSchedulePatchSchema>;

/** The whole ordered set; the first layer has the highest precedence. */
export const NativeLayersPutSchema = z
  .object({ layers: z.array(NativeLayerInputSchema).max(NATIVE_ONCALL_LIMITS.layersMax) })
  .strict()
  .refine((b) => new Set(b.layers.filter((l) => l.id).map((l) => l.id)).size === b.layers.filter((l) => l.id).length, {
    message: 'a layer id appears twice',
  });
export type NativeLayersPut = z.infer<typeof NativeLayersPutSchema>;

export const NativeOverrideCreateSchema = z
  .object({ userId: uuid, startsAt: instant, endsAt: instant })
  .strict()
  .refine((o) => Date.parse(o.endsAt) > Date.parse(o.startsAt), { message: 'endsAt must be after startsAt', path: ['endsAt'] })
  .refine((o) => Date.parse(o.endsAt) - Date.parse(o.startsAt) <= NATIVE_ONCALL_LIMITS.overrideMaxDays * 86_400_000, {
    message: `an override is at most ${NATIVE_ONCALL_LIMITS.overrideMaxDays} days`,
    path: ['endsAt'],
  });
export type NativeOverrideCreate = z.infer<typeof NativeOverrideCreateSchema>;

export const NativePolicyTargetSchema = z.object({ kind: z.enum(['schedule', 'user']), id: uuid }).strict();

export const NativePolicyStepSchema = z
  .object({
    targets: z.array(NativePolicyTargetSchema).min(1).max(NATIVE_ONCALL_LIMITS.targetsMax),
    waitMinutes: z.number().int().min(NATIVE_ONCALL_LIMITS.waitMinutesMin).max(NATIVE_ONCALL_LIMITS.waitMinutesMax),
  })
  .strict();

const steps = z.array(NativePolicyStepSchema).min(1).max(NATIVE_ONCALL_LIMITS.stepsMax);
const repeat = z.number().int().min(0).max(NATIVE_ONCALL_LIMITS.repeatMax);

export const NativePolicyCreateSchema = z.object({ name, steps, repeat: repeat.default(0) }).strict();
export type NativePolicyCreate = z.infer<typeof NativePolicyCreateSchema>;

export const NativePolicyPatchSchema = z
  .object({ name: name.optional(), steps: steps.optional(), repeat: repeat.optional() })
  .strict()
  .refine((p) => p.name !== undefined || p.steps !== undefined || p.repeat !== undefined, { message: 'nothing to change' });
export type NativePolicyPatch = z.infer<typeof NativePolicyPatchSchema>;

export const NativeOnCallSourcePutSchema = z
  .object({ source: z.enum(['derived', 'landfall']), defaultPolicyId: uuid.nullable().optional() })
  .strict();
export type NativeOnCallSourcePut = z.infer<typeof NativeOnCallSourcePutSchema>;

/** Both optional: the default window is now to 14 days ahead. */
export const NativeShiftsQuerySchema = z.object({ from: instant.optional(), to: instant.optional() });
export type NativeShiftsQuery = z.infer<typeof NativeShiftsQuerySchema>;

/** The timeline: both optional (default is the current week in the schedule's
 * zone); the service refuses a window over 31 days. */
export const NativeTimelineQuerySchema = z.object({ from: instant.optional(), to: instant.optional() });
export type NativeTimelineQuery = z.infer<typeof NativeTimelineQuerySchema>;
