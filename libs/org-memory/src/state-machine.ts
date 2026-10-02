// state-machine.ts — the pure status transition table from data-model.md's
// diagram. A single source of truth for which `MemoryEventType` may move an
// entry from which `MemoryEntryStatus` to which other one, so the projection
// logic (`apps/core-api/src/org-memory/org-memory.repository.ts`) and this
// library's tests can never disagree about what's a valid transition.
import type { MemoryEntryStatus, MemoryEventType } from './types';

/** `null` means the transition is not permitted from that status. */
export function nextStatus(current: MemoryEntryStatus | null, eventType: MemoryEventType): MemoryEntryStatus | null {
  switch (eventType) {
    case 'memory.entry.created':
      return current === null ? 'active' : null;
    case 'memory.entry.revised':
      return current === 'active' ? 'active' : null;
    case 'memory.entry.conflict_flagged':
      return current === 'active' ? 'conflicted' : null;
    case 'memory.entry.downgraded':
      // Retained forever once downgraded (per the user's explicit direction) —
      // a downgrade from `active` OR `conflicted` both land here; there is no
      // path back out except an admin correction (`corrected` re-activates).
      return current === 'active' || current === 'conflicted' ? 'downgraded' : null;
    case 'memory.entry.corrected':
      // An admin correction resolves a conflict back to active, or edits an
      // otherwise-active entry in place. Downgraded/deleted are not corrected
      // back to life implicitly — Story 6 only ever corrects; a downgraded
      // entry that should return to active is an explicit, separate decision
      // this increment does not model (see spec.md Assumptions).
      return current === 'active' || current === 'conflicted' ? 'active' : null;
    case 'memory.entry.deleted':
      return current !== 'deleted' && current !== null ? 'deleted' : null;
    // specs/20261002-second-brain-learning-cycle. Corroboration is support for
    // a belief that is in force, so it applies to an active entry only.
    case 'memory.entry.corroborated':
      return current === 'active' ? 'active' : null;
    // A superseded entry is retired, the same resting state as a downgrade:
    // readable, never offered. Only an active entry can be superseded; a
    // contested one stays active (it is never moved to `conflicted`, which
    // would hide it from retrieval and put a human gate back).
    case 'memory.entry.superseded':
      return current === 'active' ? 'downgraded' : null;
    // A link and a withdrawal of one piece of evidence change what is known
    // ABOUT an entry, not its status. Nothing is recorded against a deleted one.
    case 'memory.entry.linked':
    case 'memory.entry.evidence_withdrawn':
      return current !== null && current !== 'deleted' ? current : null;
    // Back in force after the claim that superseded it was withdrawn. The
    // store applies this only to an entry that carries `supersededBy`; a
    // retirement by a person or by lost evidence has no way back.
    case 'memory.entry.reinstated':
      return current === 'downgraded' ? 'active' : null;
    default:
      return null;
  }
}
