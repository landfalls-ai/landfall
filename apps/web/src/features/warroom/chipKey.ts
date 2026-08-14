// chipKey.ts — feature 115 (US2 bug fix). The compound identity a presence
// chip is keyed by, as a pure function — extracted from `CrewFilter.tsx` for
// the same standalone-module-for-testability reason as
// `otherInvestigators.ts`/`shadowBadge.ts`.
//
// humanActorId ALWAYS comes from the verified session (edge.service.ts's own
// header comment), so it is the SAME across every one of a person's
// connected sessions. Keying purely by it collapses multiple concurrent edge
// agents from one person into visually identical, React-key-colliding
// chips. Keying by agentInstanceId alone has its own collision: a plain
// member with no edge agent connected carries an empty agentInstanceId, so
// two such members would collide on ''. The compound key has neither
// collision — the same `humanActorId::agentInstanceId` pair every
// server-side participant section already keys by.

export function chipKey(humanActorId: string, agentInstanceId: string): string {
  return `${humanActorId}::${agentInstanceId}`;
}
