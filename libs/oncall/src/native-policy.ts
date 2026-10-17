// native-policy.ts — PURE expansion of a native escalation policy into
// escalation levels (specs/20261017-130858-native-oncall, research.md R4 and the
// binding senior design review, finding 3).
//
// Repeat is unrolled into levels so the existing sweep keeps walking a chain
// level by level (plan.md Complexity Tracking). Level numbers are STABLE:
// `repeatIndex * steps.length + stepIndex + 1`, so step 2 of the second pass is
// always level 4 of a two-step policy whoever is on call. A step that resolves
// to nobody stays in the chain as a skipped level rather than being dropped and
// renumbering everything after it; the sweep records the skip and moves on.

export interface NativePolicyTarget {
  kind: 'schedule' | 'user';
  id: string;
}

export interface NativePolicyStep {
  targets: NativePolicyTarget[];
  /** How long this step waits for an acknowledgement, 1..60. */
  waitMinutes: number;
}

export interface NativePolicy {
  id: string;
  steps: NativePolicyStep[];
  /** Extra passes through every step after the first, 0..5. */
  repeat: number;
}

export interface SkippedStep {
  reason: 'nobody-on-call';
  /** The schedule targets of the step that had nobody on call. */
  scheduleIds: string[];
}

export interface NativePolicyLevel<R> {
  level: number;
  /** 1-based step within the policy (the same for every repeat pass). */
  step: number;
  responders: R[];
  scheduleIds: string[];
  waitMinutes: number;
  skipped?: SkippedStep;
}

export interface ExpandedPolicy<R> {
  policyId: string;
  stableLevels: true;
  levels: NativePolicyLevel<R>[];
}

/** The stable level number of step `stepIndex` (0-based) on pass `repeatIndex`. */
export function nativeLevelNumber(repeatIndex: number, stepIndex: number, stepCount: number): number {
  return repeatIndex * stepCount + stepIndex + 1;
}

/**
 * Expand `policy` at `atIso`. `resolveTarget` turns one target into the people
 * it pages at that moment: a schedule gives whoever is on call on it (or
 * nobody), a member gives that member (or nobody when they left). Responders are
 * de-duplicated within a level by `id`, first target first.
 */
export function expandPolicy<R extends { id: string }>(
  policy: NativePolicy,
  resolveTarget: (target: NativePolicyTarget, atIso: string) => R[],
  atIso: string,
): ExpandedPolicy<R> {
  const steps = policy.steps ?? [];
  const passes = Math.max(0, Math.floor(policy.repeat ?? 0)) + 1;

  // Resolve each step once: who is on call does not change between passes
  // computed at the same instant.
  const resolved = steps.map((step) => {
    const seen = new Set<string>();
    const responders: R[] = [];
    const emptySchedules: string[] = [];
    for (const target of step.targets ?? []) {
      const found = resolveTarget(target, atIso);
      if (target.kind === 'schedule' && found.length === 0) emptySchedules.push(target.id);
      for (const r of found) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        responders.push(r);
      }
    }
    const scheduleIds = (step.targets ?? []).filter((t) => t.kind === 'schedule').map((t) => t.id);
    return { step, responders, scheduleIds, emptySchedules };
  });

  const levels: NativePolicyLevel<R>[] = [];
  for (let repeatIndex = 0; repeatIndex < passes; repeatIndex++) {
    resolved.forEach((r, stepIndex) => {
      levels.push({
        level: nativeLevelNumber(repeatIndex, stepIndex, steps.length),
        step: stepIndex + 1,
        responders: r.responders,
        scheduleIds: r.scheduleIds,
        waitMinutes: r.step.waitMinutes,
        ...(r.responders.length === 0 ? { skipped: { reason: 'nobody-on-call' as const, scheduleIds: r.emptySchedules } } : {}),
      });
    });
  }
  return { policyId: policy.id, stableLevels: true, levels };
}
