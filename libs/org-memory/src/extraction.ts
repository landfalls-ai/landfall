// extraction.ts — the pure fold from already-classified incident claims to
// proposed org-memory writes (feature 054, US1/US5; specs/054-org-memory/
// research.md R1/R4, tasks.md T005/T034).
//
// DELIBERATELY DOES NOT IMPORT FROM `apps/core-api`. The caller (
// `apps/core-api/src/org-memory/org-memory-extraction.service.ts`) is
// responsible for running the platform's existing admission chokepoint —
// `projectVetting` → `projectClaims` → `classifyClaims` from `@landfall/vetting`
// and `@landfall/mcp-gateway`, exactly as `incident-reader.ts`'s
// `managerBrief()` already does — and handing this function the RESULT.
// Keeping that composition out of this library is what keeps "established"
// meaning the same thing everywhere it is decided (R1).
//
// FR-002's admission rule is made concrete here: an `established` candidate
// becomes `MemoryConfidence: 'established'`; a `working-theory` candidate is
// never silently upgraded — it is stored as `'unconfirmed'`, never omitted,
// because a labeled unconfirmed note is more useful than nothing and the spec
// permits either (Story 1, acceptance scenario 2).
import type {
  CandidateMemoryFact,
  ExistingEntryForExtraction,
  MemoryWrite,
} from './types';

/** Collapse whitespace and case so a superset/append check isn't fooled by
 * formatting differences that carry no semantic content. */
function normalize(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Cheap, deterministic signal that an appended portion of text is a
 * CORRECTION of what it was appended to, not just more detail about it (PR
 * #464 review — needs-human, resolved: tighten before merge). Still a
 * keyword heuristic, not real negation detection — no model call belongs in
 * this write path (FR-011) — but it closes the concrete case a plain
 * substring/superset test misses: "checkout-api fails due to A. Actually,
 * root cause was B, not A." contains the original claim verbatim, yet
 * substantively negates it.
 */
const CORRECTION_MARKERS = [
  'actually',
  'in fact',
  'turns out',
  'correction:',
  'not ',
  "wasn't",
  'was not',
  "isn't",
  'is not',
  'instead',
  'rather than',
  'incorrect',
  'was wrong',
  'is wrong',
  'no longer',
] as const;

function readsAsCorrection(addedText: string): boolean {
  return CORRECTION_MARKERS.some((m) => addedText.includes(m));
}

/**
 * True when `proposed` is NOT a straightforward continuation of `existing` —
 * i.e. neither equal nor a superset/append of it, OR a superset/append whose
 * added portion reads as a correction of the original (see
 * {@link readsAsCorrection}). This is the conservative, deterministic
 * conflict test T034 requires: a genuine natural-language contradiction
 * detector would be an LLM judgment call in the write path, which FR-011
 * deliberately keeps out of an unattended process. Equal or plain-superset
 * content is a normal revision; anything else that both sides are
 * `established` about is a conflict for a human to resolve.
 */
export function contentDiffers(existingSummary: string, proposedSummary: string): boolean {
  const a = normalize(existingSummary);
  const b = normalize(proposedSummary);
  if (a === b) return false;
  if (b.includes(a) || a.includes(b)) {
    const longer = b.length >= a.length ? b : a;
    const shorter = b.length >= a.length ? a : b;
    const added = longer.replace(shorter, '');
    return readsAsCorrection(added);
  }
  return true;
}

function findExisting(
  existingEntries: readonly ExistingEntryForExtraction[],
  subjectType: CandidateMemoryFact['subjectType'],
  subjectKey: string,
): ExistingEntryForExtraction | undefined {
  return existingEntries.find(
    (e) => e.status === 'active' && e.subjectType === subjectType && e.subjectKey === subjectKey,
  );
}

/**
 * Fold a batch of already-classified candidate facts (one incident's worth,
 * or several) against the organization's currently `active` entries into the
 * set of writes to perform.
 *
 * Only `status: 'active'` entries are eligible as a revision/conflict target
 * (data-model.md's state machine) — a candidate touching a subject whose only
 * existing entry is `conflicted`/`downgraded`/`deleted` creates a fresh entry
 * rather than silently reviving or bypassing a disputed/superseded one; a
 * human resolving the old entry (Story 6) is a separate, explicit action.
 *
 * Two candidates in the same batch targeting the same never-before-seen
 * subject are folded against each other in order, so a batch is idempotent
 * with itself regardless of how many candidates it contains.
 */
export function buildMemoryWrites(
  candidates: readonly CandidateMemoryFact[],
  existingEntries: readonly ExistingEntryForExtraction[],
): MemoryWrite[] {
  const writes: MemoryWrite[] = [];
  // A shallow, in-batch view of entries this batch has already proposed to
  // create, so a second candidate for the same brand-new subject in the same
  // batch revises the just-proposed entry instead of proposing a duplicate.
  const pendingBySubject = new Map<string, { title: string; summary: string; confidence: 'established' | 'unconfirmed' }>();

  for (const candidate of candidates) {
    const key = `${candidate.subjectType}::${candidate.subjectKey}`;
    const memoryConfidence: 'established' | 'unconfirmed' =
      candidate.confidence === 'established' ? 'established' : 'unconfirmed';

    const existing = findExisting(existingEntries, candidate.subjectType, candidate.subjectKey);
    const pending = pendingBySubject.get(key);

    if (!existing && !pending) {
      writes.push({
        kind: 'create',
        subjectType: candidate.subjectType,
        subjectKey: candidate.subjectKey,
        tags: candidate.tags,
        title: candidate.title,
        summary: candidate.summary,
        confidence: memoryConfidence,
        sourceIncidentId: candidate.sourceIncidentId,
        sourceClaimRef: candidate.sourceClaimRef,
      });
      pendingBySubject.set(key, { title: candidate.title, summary: candidate.summary, confidence: memoryConfidence });
      continue;
    }

    // A conflict is only possible when BOTH sides are established — an
    // unconfirmed candidate never contests settled fact, and an established
    // candidate freely supersedes a merely-unconfirmed existing note (it
    // wasn't asserted as fact, so there is nothing to contest).
    const existingConfidence = existing?.confidence ?? pending?.confidence;
    const existingSummary = existing?.summary ?? pending?.summary ?? '';
    const bothEstablished = memoryConfidence === 'established' && existingConfidence === 'established';

    if (bothEstablished && contentDiffers(existingSummary, candidate.summary)) {
      if (existing) {
        writes.push({
          kind: 'conflict',
          entryId: existing.id,
          proposedTitle: candidate.title,
          proposedSummary: candidate.summary,
          sourceIncidentId: candidate.sourceIncidentId,
          sourceClaimRef: candidate.sourceClaimRef,
        });
      }
      // A conflict against a same-batch pending `create` is deliberately not
      // representable (there is no persisted entryId yet to flag) — the
      // second candidate's content simply does not overwrite the first's;
      // it is dropped rather than silently winning or losing the batch.
      continue;
    }

    if (existing) {
      writes.push({
        kind: 'revise',
        entryId: existing.id,
        title: candidate.title,
        summary: candidate.summary,
        confidence: memoryConfidence,
        sourceIncidentId: candidate.sourceIncidentId,
        sourceClaimRef: candidate.sourceClaimRef,
      });
    } else {
      // Revising a same-batch pending create: fold in place, no new write —
      // the eventual `create` write above already carries this subject's
      // latest content once we update it here.
      const idx = writes.findIndex(
        (w) => w.kind === 'create' && w.subjectType === candidate.subjectType && w.subjectKey === candidate.subjectKey,
      );
      if (idx >= 0) {
        writes[idx] = {
          kind: 'create',
          subjectType: candidate.subjectType,
          subjectKey: candidate.subjectKey,
          tags: candidate.tags,
          title: candidate.title,
          summary: candidate.summary,
          confidence: memoryConfidence,
          sourceIncidentId: candidate.sourceIncidentId,
          sourceClaimRef: candidate.sourceClaimRef,
        };
      }
    }
    pendingBySubject.set(key, { title: candidate.title, summary: candidate.summary, confidence: memoryConfidence });
  }

  return writes;
}
