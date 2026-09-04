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

/**
 * The existing entry a candidate revises, if any — feature 20260904-095747
 * (D6, research R5): matched by `sourceClaimRef` FIRST, then by
 * `subjectType::subjectKey`.
 *
 * WHY the order matters: extraction now re-runs on a later close and derives
 * subjects from the claim's provenance rather than from statement words. An
 * entry written under the old tag-derived key (`other` / `foo-bar-baz`) and the
 * same claim re-extracted under `service` / `checkout-api` are the SAME fact;
 * matching by the claim that produced it revises that entry instead of leaving
 * two beside each other. The subject match stays for a genuinely new claim
 * about an already-known subject (a second incident about the same service).
 */
function findExisting(
  existingEntries: readonly ExistingEntryForExtraction[],
  candidate: CandidateMemoryFact,
): ExistingEntryForExtraction | undefined {
  const ref = candidate.sourceClaimRef;
  const byClaim = existingEntries.find(
    (e) =>
      e.status === 'active' &&
      (e.sourceClaimRefs ?? []).some((r) => r.incidentId === ref.incidentId && r.seq === ref.seq),
  );
  if (byClaim) return byClaim;
  return existingEntries.find(
    (e) => e.status === 'active' && e.subjectType === candidate.subjectType && e.subjectKey === candidate.subjectKey,
  );
}

/**
 * A re-extraction that changes nothing — same subject, same title, same
 * summary (modulo formatting), same confidence, from an incident the entry
 * already credits — proposes no write. Without this, every re-run on a later
 * close (feature 20260904-095747's per-close marker) would bump the entry's
 * revision for no reason. A candidate from a NEW incident still revises,
 * because attribution to that incident is itself new information; so does a
 * candidate whose only difference is the SUBJECT, because moving an entry off
 * a stale tag-derived key is exactly the migration `findExisting`'s claim-first
 * match exists for (PR #2174 review) — a subject change is a real change.
 */
function isUnchanged(existing: ExistingEntryForExtraction, candidate: CandidateMemoryFact, memoryConfidence: 'established' | 'unconfirmed'): boolean {
  return (
    existing.subjectType === candidate.subjectType &&
    existing.subjectKey === candidate.subjectKey &&
    existing.title === candidate.title &&
    normalize(existing.summary) === normalize(candidate.summary) &&
    existing.confidence === memoryConfidence &&
    (existing.sourceIncidentIds ?? []).includes(candidate.sourceIncidentId)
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
  // `index` is the position of that subject's LIVE `create` write — the one a
  // later same-batch continuation folds into. Tracked explicitly rather than
  // re-found by subject, because two distinct established facts about one
  // subject can both be pending (below), and a lookup by subject alone lands
  // on the first of them (senior review of PR #2174, finding 3).
  const pendingBySubject = new Map<string, { index: number; title: string; summary: string; confidence: 'established' | 'unconfirmed' }>();

  for (const candidate of candidates) {
    const key = `${candidate.subjectType}::${candidate.subjectKey}`;
    const memoryConfidence: 'established' | 'unconfirmed' =
      candidate.confidence === 'established' ? 'established' : 'unconfirmed';

    const existing = findExisting(existingEntries, candidate);
    const pending = pendingBySubject.get(key);

    if (existing && isUnchanged(existing, candidate, memoryConfidence)) continue;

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
      pendingBySubject.set(key, { index: writes.length - 1, title: candidate.title, summary: candidate.summary, confidence: memoryConfidence });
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
        continue;
      }
      // Two DIFFERENT established facts about the same subject in one batch
      // (feature 20260904-095747, spec US3 AS4: "two admitted claims about
      // checkout-api" are two entries filed under that service). Before real
      // subjects existed every claim had its own tag-derived key and this
      // branch was unreachable in practice; it used to DROP the second
      // candidate, because a conflict against a not-yet-persisted entry has
      // no id to flag. They are distinct claims (distinct `sourceClaimRef`s),
      // so each gets its own entry; a later incident that contests either one
      // still lands as a `conflict` through the persisted path above.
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
      pendingBySubject.set(key, { index: writes.length - 1, title: candidate.title, summary: candidate.summary, confidence: memoryConfidence });
      continue;
    }

    // The content every branch below writes — identical whichever write kind
    // carries it, so the three paths cannot drift apart.
    const content = {
      subjectType: candidate.subjectType,
      subjectKey: candidate.subjectKey,
      title: candidate.title,
      summary: candidate.summary,
      confidence: memoryConfidence,
      sourceIncidentId: candidate.sourceIncidentId,
      sourceClaimRef: candidate.sourceClaimRef,
    };

    if (existing) {
      // The candidate's subject, not the entry's: when the match came through
      // `sourceClaimRef` the entry may still be filed under a pre-D6 tag-derived
      // key, and this revise is what moves it (see the `revise` variant's doc).
      writes.push({ kind: 'revise', entryId: existing.id, ...content });
      // This subject now HAS a pending write, and the cache must point at it.
      // An unconditional `{ index: pending?.index ?? -1 }` used to run here
      // instead, planting a phantom entry with no write behind it: a later
      // same-batch candidate for the same subject then read `pending` as
      // truthy (so it skipped `create`) and folded into index -1 (so it wrote
      // nothing at all) — the fact vanished with no create, revise, conflict
      // or log. Reported by the fourth automated review of PR #2174.
      pendingBySubject.set(key, { index: writes.length - 1, title: candidate.title, summary: candidate.summary, confidence: memoryConfidence });
      continue;
    }

    // No persisted entry: fold into this batch's own pending write for the
    // subject when there is one, KEEPING ITS KIND — folding a `revise` into a
    // `create` would abandon the entry that revise was correcting and file a
    // duplicate beside it. With nothing foldable, the fact gets its own create
    // rather than being dropped.
    const pendingIdx = pending && pending.index >= 0 ? pending.index : -1;
    const prior = pendingIdx >= 0 ? writes[pendingIdx] : undefined;
    if (prior?.kind === 'revise') {
      writes[pendingIdx] = { ...prior, ...content };
    } else if (prior?.kind === 'create') {
      writes[pendingIdx] = { ...prior, ...content, tags: candidate.tags };
    } else {
      writes.push({ kind: 'create', ...content, tags: candidate.tags });
    }
    pendingBySubject.set(key, {
      index: prior ? pendingIdx : writes.length - 1,
      title: candidate.title,
      summary: candidate.summary,
      confidence: memoryConfidence,
    });
  }

  return writes;
}
