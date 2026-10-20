// admission-view.ts: what is in an incident's main context RIGHT NOW, read
// one way by everything in org-memory that asks (the learning pass before it
// drafts and again before it writes, and the downgrade detector).
//
// One composition, the platform's own chokepoint (`projectVetting` +
// `projectClaims` with the organization's effective gate: its policy and the
// moment the gate was switched on). Before the review round of 2026-10-02 the
// detector projected with `gateEnabled` alone, so the two could disagree about
// whether a finding was admitted, and a belief could be written by one and
// retired by the other.
import { projectClaims, projectVetting, type Claim, type VettingEvent } from '@landfall/vetting';
import type { AdmissionService } from '../vetting/admission.service';
import type { AdmittedOnlyOptions } from '../vetting/context-filter';
import { verifiedSeqsOf } from './claim-mapping';

export interface AdmissionView {
  gateEnabled: boolean;
  claims: Claim[];
  admittedSeqs: Set<number>;
  quarantinedSeqs: Set<number>;
  verifiedSeqs: Set<number>;
  /**
   * The options every model-facing read hands `agentVisible` (`policy`,
   * `gateEnabled`, `gateEnabledAt`, `now`), built from the same gate and the
   * same instant as the projection above. The learning pass shows its model
   * `agentVisible(timeline, undefined, view.agentVisibleOptions)`, the same
   * rows an ownerless agent would be given, so what the model reads and what
   * counts as admitted cannot disagree.
   */
  agentVisibleOptions: AdmittedOnlyOptions;
  /**
   * Whether a finding a belief rested on is no longer in the main context:
   * quarantined, or a known claim that is not admitted and was not verified
   * by the platform. A seq that is not a claim at all is never "lost": this
   * only ever answers yes on affirmative evidence.
   */
  isLost(seq: number): boolean;
}

interface GateLike {
  gateEnabled: boolean;
  policy?: unknown;
  gateEnabledAt?: string;
}

/**
 * `onGateFailure`:
 *   - `throw`: the caller is about to WRITE memory (the learning pass). A gate
 *     it could not read must not be read as "gate off", which would treat
 *     every staged claim as admitted; the pass fails and is retried.
 *   - `gate-off`: the caller only ever removes support (the detector reacting
 *     to a bus event). Reading the gate as off there can only make it remove
 *     less, which is the safe direction for a best-effort reaction.
 */
export async function projectAdmission(
  admission: Pick<AdmissionService, 'effectiveGate'>,
  slug: string,
  events: ReadonlyArray<{ seq?: number; type?: string; payload?: unknown }>,
  onGateFailure: 'throw' | 'gate-off',
): Promise<AdmissionView> {
  const gate: GateLike =
    onGateFailure === 'throw' ? await admission.effectiveGate(slug) : await admission.effectiveGate(slug).catch(() => ({ gateEnabled: false }) as GateLike);
  const vetting = projectVetting(events as unknown as VettingEvent[]);
  const now = new Date().toISOString();
  const projection = projectClaims(events as unknown as VettingEvent[], {
    ...(gate.policy ? { policy: gate.policy as never } : {}),
    gateEnabled: gate.gateEnabled,
    ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
    now,
  });
  const admittedSeqs = new Set(projection.admittedSeqs);
  const quarantinedSeqs = new Set(vetting.quarantinedSeqs);
  const verifiedSeqs = verifiedSeqsOf(events as Array<{ type?: string; payload?: unknown }>);
  const known = new Set(projection.claims.map((c) => c.seq));
  return {
    gateEnabled: gate.gateEnabled,
    claims: projection.claims,
    admittedSeqs,
    quarantinedSeqs,
    verifiedSeqs,
    agentVisibleOptions: {
      ...(gate.policy ? { policy: gate.policy as never } : {}),
      gateEnabled: gate.gateEnabled,
      ...(gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now,
    },
    isLost: (seq) => {
      if (quarantinedSeqs.has(seq)) return true;
      if (verifiedSeqs.has(seq)) return false;
      return known.has(seq) && !admittedSeqs.has(seq);
    },
  };
}
