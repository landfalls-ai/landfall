// business-extraction.ts — turn a model's reading of a business document into a catalog plan
// (specs/20261017-business-process-impact, research.md R7; US2, FR-005, FR-007).
//
// Pure. The model's output is treated as a CLAIM about the document, so before anything is planned
// each process and each dependency it names must actually appear in the document's text (when there
// is text to check; an image has none). That is the deterministic guard against a fabricated process,
// and against instruction-shaped text in a document steering the model into inventing one.
//
// A dependency is planned only when it resolves to something that already exists: another process in
// the same document, or an element already in the map. A name that resolves to nothing is reported as
// dropped, never created, so a document cannot put guessed technical elements into the map.
import { findObservedElement, normalizeElementKey } from './matching';
import { EMPTY_PROFILE, normalizeProcessProfile } from './profile';
import type { ArchitectureElement, ProcessProfile } from './types';

export const BUSINESS_EXTRACTION_LIMITS = { maxProcesses: 100, maxDependsOn: 20, maxTitle: 120, maxSummary: 1000 } as const;

export interface BusinessExtraction {
  processes: ReadonlyArray<{
    processKey?: string;
    title: string;
    summary?: string;
    owner?: string | null;
    criticalityTier?: number | null;
    rtoMinutes?: number | null;
    workaround?: string | null;
    affectedWho?: string | null;
    dependsOn?: readonly string[];
  }>;
}

export interface PlannedProcess {
  key: string;
  title: string;
  summary: string;
  profile: ProcessProfile;
}

export type PlannedLinkTarget = { kind: 'element'; elementId: string } | { kind: 'process'; processKey: string };

export interface PlannedLink {
  processKey: string;
  target: PlannedLinkTarget;
  targetTitle: string;
}

export interface BusinessExtractionPlan {
  processes: PlannedProcess[];
  links: PlannedLink[];
  dropped: { processes: string[]; links: string[] };
}

type ExistingRef = Pick<ArchitectureElement, 'id' | 'elementKey' | 'title' | 'status' | 'elementType'>;

const fold = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** Whether `name` is written in the document. Skipped (true) when there is no text, as for an image. */
export function isStatedIn(documentText: string, name: string): boolean {
  if (!documentText.trim()) return true;
  const n = fold(name);
  return n.length > 0 && fold(documentText).includes(n);
}

export function planBusinessExtraction(
  extraction: BusinessExtraction,
  ctx: { documentText: string; existing: readonly ExistingRef[]; redact: (s: string) => string },
): BusinessExtractionPlan {
  const plan: BusinessExtractionPlan = { processes: [], links: [], dropped: { processes: [], links: [] } };
  const byKey = new Map<string, PlannedProcess>();

  const raw = (extraction?.processes ?? []).slice(0, BUSINESS_EXTRACTION_LIMITS.maxProcesses);
  for (const p of raw) {
    if (typeof p?.title !== 'string') continue;
    const title = ctx.redact(String(p.title ?? '').trim().slice(0, BUSINESS_EXTRACTION_LIMITS.maxTitle));
    if (!title) continue;
    if (!isStatedIn(ctx.documentText, p.title)) {
      plan.dropped.processes.push(title);
      continue;
    }
    const key = normalizeElementKey(title);
    if (byKey.has(key)) continue;
    const attempt = normalizeProcessProfile(
      { owner: p.owner, criticalityTier: p.criticalityTier, rtoMinutes: p.rtoMinutes, workaround: p.workaround, affectedWho: p.affectedWho },
      ctx.redact,
    );
    // An out-of-range tier or target is not a reason to lose the process: keep it with the text fields only.
    const profile = attempt.ok
      ? attempt.profile
      : (() => {
          const textOnly = normalizeProcessProfile({ owner: p.owner, workaround: p.workaround, affectedWho: p.affectedWho }, ctx.redact);
          return textOnly.ok ? textOnly.profile : { ...EMPTY_PROFILE };
        })();
    byKey.set(key, { key, title, summary: ctx.redact(String(p.summary ?? '').trim().slice(0, BUSINESS_EXTRACTION_LIMITS.maxSummary)), profile });
  }
  plan.processes = [...byKey.values()];

  const live = ctx.existing.filter((e) => e.status !== 'deleted');
  for (const p of raw) {
    if (typeof p?.title !== 'string') continue;
    const from = byKey.get(normalizeElementKey(ctx.redact(String(p.title ?? '').trim().slice(0, BUSINESS_EXTRACTION_LIMITS.maxTitle))));
    if (!from) continue;
    const seen = new Set<string>();
    for (const name of (p.dependsOn ?? []).slice(0, BUSINESS_EXTRACTION_LIMITS.maxDependsOn)) {
      const label = ctx.redact(String(name ?? '').trim().slice(0, BUSINESS_EXTRACTION_LIMITS.maxTitle));
      if (!label) continue;
      if (!isStatedIn(ctx.documentText, name)) {
        plan.dropped.links.push(`${from.title} > ${label}`);
        continue;
      }
      const sameDoc = byKey.get(normalizeElementKey(label));
      if (sameDoc && sameDoc.key !== from.key) {
        const id = `p:${sameDoc.key}`;
        if (!seen.has(id)) plan.links.push({ processKey: from.key, target: { kind: 'process', processKey: sameDoc.key }, targetTitle: sameDoc.title });
        seen.add(id);
        continue;
      }
      const hit = findObservedElement(live, { key: label, title: label });
      if (hit && !seen.has(`e:${hit.id}`)) {
        plan.links.push({ processKey: from.key, target: { kind: 'element', elementId: hit.id }, targetTitle: hit.title });
        seen.add(`e:${hit.id}`);
      } else if (!hit) {
        plan.dropped.links.push(`${from.title} > ${label}`);
      }
    }
  }
  return plan;
}
