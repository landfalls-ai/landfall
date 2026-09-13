// speaking.ts — 2026-09-13 (operator directive: "when a user talks, only his
// icon with initials should be highlighted"). A live `voice.partial` carries the
// speech engine's `speaker` label (a diarization name, today the speaker's own
// name). This maps it onto the room's participants so the header avatar and
// crew chip of exactly that person can light up. Pure; unit-tested.
export interface SpeakerCandidate {
  humanActorId: string;
  displayName?: string | null;
  edgeAgentLabel?: string | null;
}

function norm(s: string | null | undefined): string {
  return String(s ?? '')
    .trim()
    .toLowerCase();
}

function tokens(name: string): string[] {
  return name.split(/[\s._@-]+/).filter(Boolean);
}

/** The `humanActorId` a speaker label refers to, or null when nobody matches.
 * Matches, in order: the id itself, the display name, the name's local part
 * (before an `@`), the agent label, and last a whole word of the name
 * ("bob" for "collab-bob" or "Bob Dylan") when exactly one person has it.
 * Case-insensitive; never a substring match, so "al" cannot light up "alice". */
export function speakerToHumanActorId(speaker: string | null | undefined, participants: readonly SpeakerCandidate[]): string | null {
  const s = norm(speaker);
  if (!s) return null;
  for (const p of participants) {
    if (norm(p.humanActorId) === s) return p.humanActorId;
  }
  for (const p of participants) {
    const name = norm(p.displayName);
    if (!name) continue;
    if (name === s || name.split('@')[0] === s) return p.humanActorId;
  }
  for (const p of participants) {
    if (norm(p.edgeAgentLabel) === s) return p.humanActorId;
  }
  const byWord = new Set<string>();
  for (const p of participants) {
    const words = [...tokens(norm(p.displayName)), ...tokens(norm(p.edgeAgentLabel))];
    if (words.includes(s)) byWord.add(p.humanActorId);
  }
  return byWord.size === 1 ? [...byWord][0] : null;
}
