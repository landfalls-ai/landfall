// incident-inputs.ts — what an incident names, apart from its canvas (specs/20261017-business-impact-v2).
//
// Pure. The alert that opened the incident (`incident.triggered`) names the resource it fired on. That is a
// system fact recorded at seq 0, so it is a reliable second way an incident reaches the architecture map,
// next to the entities of its canvas widgets. It says the resource is failing, never that a business process
// is: a process reached this way is `at-risk`, like any other reached through a dependency.

interface TimelineLike {
  type: string;
  payload?: Record<string, unknown> | null;
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The resource the triggering alert named, or `null` (no trigger, or an `unknown` entity). */
export function triggerEntityOf(events: readonly TimelineLike[]): { id: string; kind?: string; label?: string } | null {
  const triggered = events.find((e) => e.type === 'incident.triggered');
  if (!triggered) return null;
  const entity = (triggered.payload ?? {})['entity'];
  if (typeof entity === 'string') {
    const id = entity.trim();
    return id && id !== 'unknown' ? { id } : null;
  }
  if (entity && typeof entity === 'object') {
    const e = entity as Record<string, unknown>;
    const id = text(e['id']);
    if (!id || id === 'unknown') return null;
    return { id, ...(text(e['kind']) ? { kind: text(e['kind']) } : {}), ...(text(e['label']) ? { label: text(e['label']) } : {}) };
  }
  return null;
}
