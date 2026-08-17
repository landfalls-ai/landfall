// Shared formatting helpers.

/** ms → compact human duration ("—" when null). */
export function fmtDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return '<1s';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

/** seconds → HH:MM:SS (the header's ELAPSED stat). */
export function fmtClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/** ISO timestamp → local HH:MM ("" when absent/invalid). */
export function fmtTime(iso: string | undefined | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Initials for a display name ("maya.k" → "MK", "ria" → "RI"). */
export function initials(name: string): string {
  const parts = (name ?? '').split(/[\s._@-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (name ?? '').slice(0, 2).toUpperCase() || '??';
}

/**
 * feature 024: the human-readable name for a participant — NEVER the raw
 * humanActorId/UUID. Prefers the resolved displayName, then the agent label,
 * then a neutral role word. Used everywhere a participant is shown.
 */
export function participantName(p: {
  displayName?: string | null;
  edgeAgentLabel?: string | null;
  kind?: string | null;
}): string {
  if (p.displayName && p.displayName.trim()) return p.displayName.trim();
  if (p.edgeAgentLabel && p.edgeAgentLabel.trim()) return p.edgeAgentLabel.trim();
  return p.kind === 'guest' ? 'Guest' : p.kind === 'agent' ? 'Agent' : 'Investigator';
}

/**
 * The platform diagnosis agent's display name, everywhere a person reads it.
 *
 * The agent is **Beacon** (operator decision, 2026-08-17). It used to render as
 * the literal string "Diagnosis Agent", hardcoded separately in four
 * components, while the marketing site simultaneously introduced Beacon as the
 * agent's persona and the product never used the word. Two names for one
 * teammate, split by which surface you happened to be looking at.
 *
 * This is a DISPLAY name only. Nothing about the actor model changes: the
 * timeline's `agent.*` event family, `actorType: 'agent'`, and every internal
 * identifier are untouched, because renaming those would rewrite event history
 * for a cosmetic gain. Anything reading the timeline still sees exactly what it
 * saw before.
 *
 * `AGENT_ROLE` exists for the surfaces where a first-time reader needs to know
 * what Beacon *is*. Use `AGENT_NAME` alone once the room has established it
 * (chat bubbles, the typing indicator), and pair it with the role on
 * first-encounter surfaces.
 */
export const AGENT_NAME = 'Beacon';

/** What Beacon is, for surfaces where the name alone would not tell a
 * first-time reader anything. Deliberately lowercase: it is a role, not a
 * second name. */
export const AGENT_ROLE = 'diagnosis agent';
