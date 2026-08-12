// a7-templated-disclosure.ts — FR-014: content assembled from a fixed template
// with no synthesis MUST be distinguishable, on every surface that shows it,
// from synthesized analysis. `synthesized: false` (T004, data-model.md §9) is
// now stamped at both of `chat-reaction.service.ts`'s template call sites —
// this assertion checks that anything so flagged ALSO carries the disclosure
// marker a later surface (Phase 5/US3, T034) is responsible for consuming and
// rendering. That marker (`disclosedAsTemplated: true`, chosen here as the
// exact field name Phase 5's implementer should add) does not exist anywhere
// yet, so this assertion correctly, honestly fails today for every
// `synthesized:false` event on the timeline — there is no bug in the
// assertion; the disclosure UI genuinely doesn't exist yet (SC-002).
import type { HarnessRun, PitfallAssertion } from '../types';
import { evidence, payloadOf } from './timeline-helpers';

export function assertTemplatedDisclosure(run: HarnessRun): PitfallAssertion {
  const templated = run.events.filter((e) => payloadOf(e).synthesized === false);

  if (templated.length === 0) {
    return { id: 'A7', verdict: 'pass', evidence: evidence({ dbRow: { table: 'Incident', id: run.dbSnapshot.incident.id } }), shortfall: null };
  }

  const undisclosed = templated.find((e) => payloadOf(e).disclosedAsTemplated !== true);
  if (undisclosed) {
    return {
      id: 'A7',
      verdict: 'fail',
      evidence: evidence({ seq: undisclosed.seq }),
      shortfall: `${undisclosed.type} (seq ${undisclosed.seq}) is synthesized:false but carries no disclosedAsTemplated marker — a reader cannot tell it apart from real analysis`,
    };
  }

  return { id: 'A7', verdict: 'pass', evidence: evidence({ seq: templated.at(-1)?.seq }), shortfall: null };
}
