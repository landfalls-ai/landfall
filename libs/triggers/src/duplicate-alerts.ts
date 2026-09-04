// duplicate-alerts.ts — the pure planning half of
// `tools/archive-duplicate-alert-incidents.ts` (20260904-090804, FR-012).
//
// Rooms opened before alert identity existed carry no `externalRef`, so the
// only identity available for the backlog is the title-and-entity fallback.
// Among the OPEN rooms sharing one, keep the newest and archive the rest —
// unless a person (or their companion) acted in a room, in which case it is a
// real investigation and is listed for a human instead of archived.

export interface DuplicateCandidate {
  id: string;
  title: string;
  /** `kind:id` of the trigger entity, or '' when unknown. */
  entity: string;
  status: string | null;
  createdAt: string;
  /** Actor types seen on the room's timeline. */
  actorTypes: string[];
}

export interface DuplicatePlan {
  /** Rooms to archive, each with the room it duplicates. */
  archive: Array<{ id: string; title: string; keptIncidentId: string }>;
  /** Rooms that share an identity but carry human or companion activity. */
  protectedRooms: Array<{ id: string; title: string; keptIncidentId: string; actorTypes: string[] }>;
  /** Identity → the room kept open. */
  kept: Array<{ identity: string; id: string; siblings: number }>;
}

export const ENDED_STATUSES = new Set(['resolved', 'closed', 'mitigated', 'recovered', 'done', 'archived']);
const PROTECTING_ACTORS = new Set(['human', 'edge']);

export function fallbackIdentity(title: string, entity: string): string {
  return `${title.trim().toLowerCase()}|${entity.trim().toLowerCase()}`;
}

/** Newest first by `createdAt`, then by id for determinism. */
function newestFirst(a: DuplicateCandidate, b: DuplicateCandidate): number {
  const t = b.createdAt.localeCompare(a.createdAt);
  return t !== 0 ? t : b.id.localeCompare(a.id);
}

export function planDuplicateArchives(candidates: readonly DuplicateCandidate[]): DuplicatePlan {
  const open = candidates.filter((c) => !ENDED_STATUSES.has((c.status ?? '').toLowerCase()));
  const groups = new Map<string, DuplicateCandidate[]>();
  for (const c of open) {
    const key = fallbackIdentity(c.title, c.entity);
    const list = groups.get(key) ?? [];
    list.push(c);
    groups.set(key, list);
  }
  const plan: DuplicatePlan = { archive: [], protectedRooms: [], kept: [] };
  for (const [identity, list] of groups) {
    if (list.length < 2) continue;
    const sorted = [...list].sort(newestFirst);
    const keep = sorted[0];
    plan.kept.push({ identity, id: keep.id, siblings: sorted.length - 1 });
    for (const dup of sorted.slice(1)) {
      const protecting = dup.actorTypes.filter((a) => PROTECTING_ACTORS.has(a));
      if (protecting.length > 0) {
        plan.protectedRooms.push({ id: dup.id, title: dup.title, keptIncidentId: keep.id, actorTypes: [...new Set(protecting)] });
      } else {
        plan.archive.push({ id: dup.id, title: dup.title, keptIncidentId: keep.id });
      }
    }
  }
  return plan;
}
