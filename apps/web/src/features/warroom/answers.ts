// answers.ts — feature 20260817-095429 (FR-022). Links a human's question to
// a later edge contribution that answers them BY NAME ("@jhonny re …"). In
// Landfall 51 the operator's "what is the issue?" got a template auto-reply
// at once and the real answer nine minutes later as an unrelated "finding".
// Pure; ambiguity (two members with one name) is accepted, not guessed at.
export interface AnswerEventLike {
  seq?: number;
  type: string;
  occurredAt?: string;
  payload?: Record<string, unknown> | null;
}

export interface AnswerRef {
  seq: number;
  displayName: string;
  edgeAgentLabel?: string;
  occurredAt?: string;
}

function mentions(text: string, name: string): boolean {
  const t = text.trimStart();
  if (!t.startsWith('@')) return false;
  const rest = t.slice(1);
  if (!rest.toLowerCase().startsWith(name.toLowerCase())) return false;
  const boundary = rest.charAt(name.length);
  return boundary === '' || /[\s.,:;!?)\]]/.test(boundary);
}

/** questionSeq → answers (edge findings/notes addressed to that asker), oldest first. */
export function answersFor(events: readonly AnswerEventLike[]): Map<number, AnswerRef[]> {
  const out = new Map<number, AnswerRef[]>();
  const questions: Array<{ seq: number; name: string }> = [];
  for (const e of events) {
    if (e.type === 'chat.message' && typeof e.seq === 'number') {
      const name = typeof e.payload?.displayName === 'string' ? e.payload.displayName.trim() : '';
      if (name) questions.push({ seq: e.seq, name });
      continue;
    }
    if (e.type !== 'edge.finding' || typeof e.seq !== 'number') continue;
    const text = typeof e.payload?.text === 'string' ? e.payload.text : '';
    if (!text.trimStart().startsWith('@')) continue;
    for (const q of questions) {
      if (q.seq >= e.seq || !mentions(text, q.name)) continue;
      const list = out.get(q.seq) ?? [];
      list.push({
        seq: e.seq,
        displayName: typeof e.payload?.displayName === 'string' ? e.payload.displayName : 'Investigator',
        edgeAgentLabel: typeof e.payload?.edgeAgentLabel === 'string' ? e.payload.edgeAgentLabel : undefined,
        occurredAt: e.occurredAt,
      });
      out.set(q.seq, list);
    }
  }
  return out;
}
