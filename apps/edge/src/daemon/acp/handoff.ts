// handoff.ts — FR-039, NARROWED (Landfall Edge T169;
// `contracts/acp-extension.md` §7, plan.md correction 3).
//
// ⚠️ THE SPEC ASSUMED A CAPABILITY THAT DOES NOT EXIST, AND THE ADAPTER
// ADVERTISES A FIELD THAT MAKES IT LOOK LIKE IT DOES. Every target adapter
// advertises `loadSession: true` (5/5, T002). But the Claude adapter's resume
// path passes `resume: params.sessionId` straight into the SDK, which resolves
// against *THAT MACHINE'S* local transcript store via a locally-spawned binary.
// There is NO WIRE FORMAT for moving a session to another laptop and no stable
// network transport to reach the first one. A `loadSession` check is therefore
// NOT evidence that a cross-machine handoff will work; it is evidence of the
// opposite kind — the call succeeds locally and finds nothing.
//
//   same machine (shift change at one desk) → `session/load`, a genuine resume
//   CROSS-MACHINE (the spec's actual scenario) → Edge RECONSTRUCTS context from
//                                                Landfall's own authoritative
//                                                timeline into a NEW local
//                                                session
//
// ⚠️ RECONSTRUCTION IS NOT A DEGRADED RESUME. It is the CORRECT mechanism, and
// it is better than a moved session would be: the timeline is the authoritative
// record (FR-001, A7), so what the incoming investigator receives is what the
// ROOM knows, not what one laptop's transcript happened to contain. A moved
// session would carry the outgoing investigator's private local context —
// including whatever their agent read off their own disk — onto somebody else's
// machine, which is a data-boundary decision nobody made.
//
// ⚠️ OWNERSHIP TRANSFERS ONLY ON EXPLICIT CONFIRMATION BY THE INCOMING
// INVESTIGATOR (FR-039, §7) — NEVER IMPLICITLY WITH THE SESSION. A hand-off
// that moved line claims automatically would silently make somebody the owner
// of work they have not read, and FR-029's arbitration would then show a holder
// who never claimed anything. The claim transfer is a separate, human act on
// the decision surface (`line-claims`), and this module produces the CONTEXT
// only.
import type { IncidentDelivery } from '@landfall/contracts';

import { CONTEXT_FRAMING, MAX_ENTRIES_PER_PROMPT, contextUri } from './context-block';

/** Which of §7's two cases applies. */
export type HandoffMode =
  /** One machine, two people. A genuine ACP resume. */
  | 'session-load'
  /** Two machines. Reconstruct from Landfall's timeline into a NEW session. */
  | 'timeline-reconstruction';

export interface HandoffDecision {
  mode: HandoffMode;
  /** Why. Surfaced to both investigators — a hand-off is the moment somebody
   * decides whether to trust that the context arrived. */
  reason: string;
}

export interface HandoffInput {
  /** The machine the outgoing session ran on. */
  fromMachineId: string;
  /** The machine the incoming investigator is on. */
  toMachineId: string;
  /** `agentCapabilities.loadSession`, as OBSERVED (T151). */
  loadSession: boolean;
}

/**
 * Choose the mechanism.
 *
 * ⚠️ THE MACHINE COMPARISON COMES FIRST, BEFORE `loadSession` IS EVEN READ.
 * Ordering it the other way would let an adapter's advertised capability decide
 * a question about topology, which is exactly the mistake §7 documents: five of
 * five adapters advertise `loadSession`, and on a different machine every one
 * of them resolves against a transcript store that does not contain the
 * session.
 */
export function decideHandoff(input: HandoffInput): HandoffDecision {
  if (input.fromMachineId !== input.toMachineId) {
    return {
      mode: 'timeline-reconstruction',
      reason:
        'the incoming investigator is on a different machine, and an ACP session cannot be moved between ' +
        "machines — Landfall rebuilds the context from the war room's own timeline instead",
    };
  }
  if (!input.loadSession) {
    return {
      mode: 'timeline-reconstruction',
      reason: 'this adapter does not advertise loadSession, so there is no session to resume even locally',
    };
  }
  return {
    mode: 'session-load',
    reason: 'same machine and the adapter advertises loadSession, so the session resumes in place',
  };
}

/**
 * The reconstruction payload: what the incoming investigator's NEW local
 * session is seeded with.
 *
 * ⚠️ IT IS THE SAME CARRIER AS AN ORDINARY CONTEXT BLOCK, NOT A SECOND FORMAT.
 * `context-block.ts`'s framing and attribution rules apply unchanged, because
 * the failure they prevent is unchanged: an agent that cannot tell whose finding
 * it is reports a teammate's work as its own, and a hand-off is when the whole
 * of somebody else's work arrives at once.
 *
 * ⚠️ AND IT CARRIES NO OWNERSHIP. `lineClaims` is included as READ-ONLY text so
 * the incoming investigator can SEE what is claimed and by whom; nothing here
 * transfers a claim. FR-039's explicit confirmation is a separate human act.
 */
export interface HandoffContext {
  uri: string;
  text: string;
  /** How many timeline entries were carried. Reported so a hand-off that
   * arrived thin is visible rather than assumed complete. */
  entriesCarried: number;
  /** Entries left behind by the cap — available on read (A6), never lost. */
  entriesDeferred: number;
}

export interface HandoffContextInput {
  incidentId: string;
  /** The room's recent entries, oldest first, already filtered and attributed
   * by the control plane (§2's rule: Edge does not re-decide relevance). */
  entries: readonly IncidentDelivery[];
  /** Lines currently claimed, as `label → holder display name`. Read-only. */
  lineClaims?: ReadonlyArray<{ label: string; holderDisplayName: string }>;
  outgoingDisplayName?: string;
  incomingDisplayName?: string;
  /** How many entries to carry. Defaults to the same per-prompt cap an ordinary
   * delivery uses — a hand-off is not licence to blow the context window. */
  maxEntries?: number;
}

export function buildHandoffContext(input: HandoffContextInput): HandoffContext {
  const cap = input.maxEntries ?? MAX_ENTRIES_PER_PROMPT;
  const attributed = input.entries.filter((entry) => entry.attribution?.displayName);
  const ordered = [...attributed].sort((a, b) => a.seq - b.seq);
  // The MOST RECENT entries, not the oldest: a hand-off is about what is
  // happening now. `slice(-cap)` keeps `seq` order.
  const carried = ordered.slice(-cap);
  const deferred = ordered.length - carried.length;
  const asOfSeq = carried.length > 0 ? carried[carried.length - 1]!.seq : 0;

  const lines: string[] = [CONTEXT_FRAMING, ''];
  lines.push(
    `Shift hand-off${input.outgoingDisplayName ? ` from ${input.outgoingDisplayName}` : ''}` +
      `${input.incomingDisplayName ? ` to ${input.incomingDisplayName}` : ''}. ` +
      'This context was rebuilt from the war room timeline, not copied from the previous machine.',
  );
  lines.push('');

  if (input.lineClaims && input.lineClaims.length > 0) {
    lines.push('Lines currently claimed (ownership does NOT transfer with this hand-off — confirm it in Landfall):');
    for (const claim of input.lineClaims) {
      lines.push(`- ${claim.label} — held by ${claim.holderDisplayName}`);
    }
    lines.push('');
  }

  lines.push('Recent room activity:');
  for (const entry of carried) {
    const { displayName, actorKind, agentLabel } = entry.attribution;
    const who = agentLabel ? `${displayName} via ${agentLabel} (${actorKind})` : `${displayName} (${actorKind})`;
    const body =
      typeof entry.entry.text === 'string'
        ? entry.entry.text
        : typeof entry.entry.summary === 'string'
          ? entry.entry.summary
          : String(entry.entry.type ?? '');
    lines.push(`- [seq ${entry.seq}] ${who}: ${body.replace(/\s+/g, ' ').trim()}`);
  }

  if (deferred > 0) {
    lines.push('');
    lines.push(
      `${deferred} earlier entr${deferred === 1 ? 'y is' : 'ies are'} in the Landfall panel and can be read there.`,
    );
  }

  return {
    uri: contextUri(input.incidentId, asOfSeq),
    text: `${lines.join('\n')}\n`,
    entriesCarried: carried.length,
    entriesDeferred: deferred,
  };
}
