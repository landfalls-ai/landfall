// native-oncall.spec.ts — request validation for native on-call
// (specs/20261017-130858-native-oncall, contracts/http.md).
import {
  NativeLayersPutSchema,
  NativeOnCallSourcePutSchema,
  NativeOverrideCreateSchema,
  NativePolicyCreateSchema,
  NativeScheduleCreateSchema,
  NativeTimelineQuerySchema,
  isSupportedTimeZone,
} from '../src';

const U1 = '0199a0f0-0000-7000-8000-000000000001';
const U2 = '0199a0f0-0000-7000-8000-000000000002';

const layer = {
  name: 'Primary',
  startsAtLocal: '2026-03-02T09:00',
  shift: { kind: 'weekly' },
  handoffTime: '09:00',
  memberUserIds: [U1, U2],
  restrictions: [{ days: ['mon', 'fri'], from: '22:00', to: '06:00' }],
};

describe('native on-call request bodies', () => {
  it('accepts a schedule in a real zone and refuses an unknown one', () => {
    expect(NativeScheduleCreateSchema.safeParse({ name: 'Platform primary', timeZone: 'Europe/London' }).success).toBe(true);
    expect(NativeScheduleCreateSchema.safeParse({ name: 'x', timeZone: 'UTC' }).success).toBe(true);
    expect(NativeScheduleCreateSchema.safeParse({ name: 'x', timeZone: 'Mars/Olympus' }).success).toBe(false);
    expect(NativeScheduleCreateSchema.safeParse({ name: '', timeZone: 'UTC' }).success).toBe(false);
    expect(isSupportedTimeZone('Asia/Jerusalem')).toBe(true);
  });

  it('validates layers: shift kinds, hours bounds, HH:mm, weekdays and ids', () => {
    expect(NativeLayersPutSchema.safeParse({ layers: [layer] }).success).toBe(true);
    expect(NativeLayersPutSchema.safeParse({ layers: [{ ...layer, shift: { kind: 'hours', hours: 337 } }] }).success).toBe(false);
    expect(NativeLayersPutSchema.safeParse({ layers: [{ ...layer, shift: { kind: 'hours', hours: 12 } }] }).success).toBe(true);
    expect(NativeLayersPutSchema.safeParse({ layers: [{ ...layer, handoffTime: '24:00' }] }).success).toBe(false);
    expect(NativeLayersPutSchema.safeParse({ layers: [{ ...layer, restrictions: [{ days: ['Monday'], from: '09:00', to: '17:00' }] }] }).success).toBe(false);
    expect(NativeLayersPutSchema.safeParse({ layers: [{ ...layer, endsAtLocal: '2026-03-01T09:00' }] }).success).toBe(false);
    expect(NativeLayersPutSchema.safeParse({ layers: [{ ...layer, id: U1 }, { ...layer, id: U1 }] }).success).toBe(false);
    expect(NativeLayersPutSchema.safeParse({ layers: [{ ...layer, memberUserIds: Array(51).fill(U1) }] }).success).toBe(false);
  });

  it('bounds overrides to after their start and at most 31 days', () => {
    expect(NativeOverrideCreateSchema.safeParse({ userId: U1, startsAt: '2026-03-05T18:00:00Z', endsAt: '2026-03-06T09:00:00Z' }).success).toBe(true);
    expect(NativeOverrideCreateSchema.safeParse({ userId: U1, startsAt: '2026-03-05T18:00:00Z', endsAt: '2026-03-05T18:00:00Z' }).success).toBe(false);
    expect(NativeOverrideCreateSchema.safeParse({ userId: U1, startsAt: '2026-03-01T00:00:00Z', endsAt: '2026-04-02T00:00:00Z' }).success).toBe(false);
  });

  it('bounds policies: 1 to 10 steps, 1 to 10 targets, waits 1 to 60, repeat 0 to 5', () => {
    const step = { targets: [{ kind: 'schedule', id: U1 }], waitMinutes: 5 };
    expect(NativePolicyCreateSchema.safeParse({ name: 'Platform', steps: [step], repeat: 2 }).success).toBe(true);
    expect(NativePolicyCreateSchema.parse({ name: 'Platform', steps: [step] }).repeat).toBe(0);
    expect(NativePolicyCreateSchema.safeParse({ name: 'P', steps: [] }).success).toBe(false);
    expect(NativePolicyCreateSchema.safeParse({ name: 'P', steps: [{ ...step, waitMinutes: 61 }] }).success).toBe(false);
    expect(NativePolicyCreateSchema.safeParse({ name: 'P', steps: [step], repeat: 6 }).success).toBe(false);
    expect(NativePolicyCreateSchema.safeParse({ name: 'P', steps: [{ ...step, targets: [] }] }).success).toBe(false);
  });

  it('takes a source of derived or landfall', () => {
    expect(NativeOnCallSourcePutSchema.safeParse({ source: 'landfall', defaultPolicyId: U1 }).success).toBe(true);
    expect(NativeOnCallSourcePutSchema.safeParse({ source: 'pagerduty' }).success).toBe(false);
  });

  it('takes an optional from and to for the timeline, as instants', () => {
    expect(NativeTimelineQuerySchema.safeParse({}).success).toBe(true);
    expect(NativeTimelineQuerySchema.safeParse({ from: '2026-03-02T00:00:00Z', to: '2026-03-09T00:00:00Z' }).success).toBe(true);
    expect(NativeTimelineQuerySchema.safeParse({ from: 'yesterday' }).success).toBe(false);
  });
});
