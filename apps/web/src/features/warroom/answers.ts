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

/** The names an asker can be addressed by: the stamped display name and, when
 * that is an email (#1305's fallback), its local part ("jhonny@x.y" → "jhonny"). */
export function askerNames(displayName: string): string[] {
  const t = displayName.trim();
  if (!t) return [];
  const at = t.indexOf('@');
  return at > 0 && !/\s/.test(t) ? [t, t.slice(0, at)] : [t];
}

/** questionSeq → answers (edge findings/notes addressed to that asker), oldest first. */
export function answersFor(events: readonly AnswerEventLike[]): Map<number, AnswerRef[]> {
  const out = new Map<number, AnswerRef[]>();
  const questions: Array<{ seq: number; names: string[] }> = [];
  for (const e of events) {
    if (e.type === 'chat.message' && typeof e.seq === 'number') {
      const names = askerNames(typeof e.payload?.displayName === 'string' ? e.payload.displayName : '');
      if (names.length) questions.push({ seq: e.seq, names });
      continue;
    }
    if (e.type !== 'edge.finding' || typeof e.seq !== 'number') continue;
    const text = typeof e.payload?.text === 'string' ? e.payload.text : '';
    if (!text.trimStart().startsWith('@')) continue;
    for (const q of questions) {
      if (q.seq >= e.seq || !q.names.some((n) => mentions(text, n))) continue;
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

/**
 * FR-021: a template auto-reply (`agent.message` with `disclosedAsTemplated`
 * and an `inReplyToSeq`) is placed DIRECTLY under the question it answers,
 * even when the diagnosis agent's query rows landed between the two on the
 * timeline (Landfall 51: question, then "denied · logs", then the reply).
 * Presentation-only reordering; every other row keeps timeline order.
 */
export function attachAutoReplies<E extends AnswerEventLike>(events: readonly E[]): E[] {
  const replies = new Map<number, E[]>();
  const rest: E[] = [];
  const questionSeqs = new Set(events.filter((e) => e.type === 'chat.message' && typeof e.seq === 'number').map((e) => e.seq as number));
  for (const e of events) {
    const p = e.payload ?? {};
    if (e.type === 'agent.message' && p.disclosedAsTemplated === true) {
      // Prefer the stamped seq; when it does not name a question in this feed
      // (a numeric string, or a seq that fell out of view), fall back to the
      // template's own quoted question: `Re: "<question>" — …`.
      let target: number | null = null;
      const raw = p.inReplyToSeq;
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
      if (Number.isFinite(n) && questionSeqs.has(n)) target = n;
      if (target === null) {
        const m = /^Re:\s*"([^"]{1,120})"/.exec(String(p.text ?? ''));
        if (m) {
          const quoted = m[1];
          for (let i = events.length - 1; i >= 0; i -= 1) {
            const q = events[i];
            if (q.type !== 'chat.message' || typeof q.seq !== 'number' || q.seq >= (e.seq ?? Infinity)) continue;
            const qt = String(q.payload?.text ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
            if (qt === quoted) { target = q.seq; break; }
          }
        }
      }
      if (target !== null) {
        const list = replies.get(target) ?? [];
        list.push(e);
        replies.set(target, list);
        continue;
      }
    }
    rest.push(e);
  }
  if (replies.size === 0) return [...events];
  const out: E[] = [];
  for (const e of rest) {
    out.push(e);
    if (typeof e.seq === 'number' && replies.has(e.seq)) {
      out.push(...(replies.get(e.seq) as E[]));
      replies.delete(e.seq);
    }
  }
  return out;
}
