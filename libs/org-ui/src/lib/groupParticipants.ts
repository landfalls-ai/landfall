// groupParticipants.ts — 2026-09-13. The post-incident record keeps one
// participant section per agent SESSION (`humanActorId::agentInstanceId`), so a
// person who ran three agents appeared three times and a room of three humans
// read "Participants 10". The page shows people: one row per human, their
// agent labels beside the name, contributions summed, items concatenated.
export interface ParticipantLike {
  humanActorId: string;
  agentInstanceId?: string;
  displayName?: string;
  edgeAgentLabel?: string;
  kind?: string;
  contributions: number;
  items: string[];
}

export interface HumanParticipant {
  humanActorId: string;
  displayName?: string;
  kind?: string;
  agentLabels: string[];
  contributions: number;
  items: string[];
}

export function groupParticipantsByHuman(sections: readonly ParticipantLike[]): HumanParticipant[] {
  const byHuman = new Map<string, HumanParticipant>();
  for (const s of sections) {
    const cur = byHuman.get(s.humanActorId) ?? { humanActorId: s.humanActorId, displayName: undefined, kind: undefined, agentLabels: [], contributions: 0, items: [] };
    if (!cur.displayName && s.displayName) cur.displayName = s.displayName;
    if (!cur.kind && s.kind) cur.kind = s.kind;
    if (s.edgeAgentLabel && !cur.agentLabels.includes(s.edgeAgentLabel)) cur.agentLabels.push(s.edgeAgentLabel);
    cur.contributions += s.contributions;
    for (const item of s.items) if (!cur.items.includes(item)) cur.items.push(item);
    byHuman.set(s.humanActorId, cur);
  }
  return [...byHuman.values()];
}
