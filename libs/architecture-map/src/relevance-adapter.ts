// relevance-adapter.ts — the read-time adapter into MemoryRetriever's
// MemoryEntry shape (data-model.md §6, senior design review M1/M2/M5/M6).
//
// Tags are computed HERE, at read time, via org-memory's OWN `computeTags`
// export — never persisted on ArchitectureElement/Relationship. Grep evidence
// (research.md R9/R14): `org_memory_entries.tags` is never queried via SQL
// anywhere in this codebase, only filtered in-process after a full-table
// fetch, so computing it on the fly is byte-identical in matching behavior to
// a persisted column, with zero migration column, zero write-time step, and
// zero staleness risk.
//
// Every adapted entry gets a synthetic, `arch:`-prefixed id so a caller (in
// particular diagnosis.service.ts's recordCitation fan-out, M6) can always
// tell an architecture-derived MemoryEntry apart from a real OrgMemoryEntry
// without a second lookup.
import { computeTags, type MemoryEntry, type MemorySubjectType } from '@landfall/org-memory';
import type { ArchitectureElement, ArchitectureRelationship } from './types';

export const ARCHITECTURE_ENTRY_ID_PREFIX = 'arch:';

export function isArchitectureEntryId(id: string): boolean {
  return id.startsWith(ARCHITECTURE_ENTRY_ID_PREFIX);
}

function ageDaysSince(iso: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000));
}

function elementSubjectType(elementType: ArchitectureElement['elementType']): MemorySubjectType {
  return elementType === 'external_dependency' ? 'vendor' : 'service';
}

export interface SourceTitleResolver {
  (sourceIds: readonly string[]): string[];
}

/** data-model.md §6's element row of the adapter table. */
export function adaptArchitectureElement(el: ArchitectureElement, resolveTitles: SourceTitleResolver, now = new Date()): MemoryEntry {
  const tagText = `${el.title} ${el.summary}`;
  return {
    id: `${ARCHITECTURE_ENTRY_ID_PREFIX}element:${el.id}`,
    subjectType: elementSubjectType(el.elementType),
    subjectKey: el.elementKey,
    tags: computeTags(tagText),
    title: el.title,
    summary: el.summary,
    confidence: el.confidence,
    status: el.status === 'active' ? 'active' : 'deleted',
    revision: el.revision,
    sourceIncidentIds: [],
    createdByName: el.createdByName ?? undefined,
    createdAt: el.createdAt,
    updatedAt: el.updatedAt,
    ageDays: ageDaysSince(el.lastObservedAt, now),
    sourceDocumentTitles: resolveTitles(el.sourceIds),
  };
}

/** data-model.md §6's relationship row of the adapter table. */
export function adaptArchitectureRelationship(rel: ArchitectureRelationship, resolveTitles: SourceTitleResolver, now = new Date()): MemoryEntry {
  const tagText = rel.relationshipKey;
  return {
    id: `${ARCHITECTURE_ENTRY_ID_PREFIX}relationship:${rel.id}`,
    subjectType: 'dependency',
    subjectKey: rel.relationshipKey,
    tags: computeTags(tagText),
    title: rel.relationshipKey,
    summary: `${rel.fromElementId} ${rel.relationshipType} ${rel.toElementId}`,
    confidence: rel.confidence,
    status: rel.status === 'active' ? 'active' : 'deleted',
    revision: rel.revision,
    sourceIncidentIds: [],
    createdByName: rel.createdByName ?? undefined,
    createdAt: rel.createdAt,
    updatedAt: rel.updatedAt,
    ageDays: ageDaysSince(rel.lastObservedAt, now),
    sourceDocumentTitles: resolveTitles(rel.sourceIds),
  };
}
