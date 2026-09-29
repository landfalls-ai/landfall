// structure.ts — recover the shape an agent gave its finding (spec
// 20260929-230000-finding-text-timeline, FR-001).
//
// A statement reaches us either as written (line breaks kept, the `text`
// field) or flattened to one line by the server (older claims, or the
// `statement` field). From line breaks the shape is exact; from flattened
// text it is recovered from inline " - " separators and "Label: value"
// patterns. Nothing is ever reordered or dropped: joining the lead, the
// lines and the sources gives back every word.

export type BriefLine =
  | { kind: 'kv'; label: string; value: string }
  | { kind: 'log'; label: string; level: string | null; line: string }
  | { kind: 'text'; text: string };

export interface Brief {
  lead: string;
  lines: BriefLine[];
  sources: string | null;
  /** The shape came from real line breaks rather than inline separators. */
  fromLineBreaks: boolean;
}

const LEVEL = /^(TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|ERR|CRITICAL|FATAL)\b/;

export function parseLine(raw: string): BriefLine {
  const seg = raw.trim();
  const q = /^(.*?),?\s*verbatim:\s*[“"](.+?)[”"]\s*$/.exec(seg);
  if (q) {
    const lv = LEVEL.exec(q[2]);
    return { kind: 'log', label: q[1].trim(), level: lv ? lv[1].replace('WARNING', 'WARN') : null, line: q[2].trim() };
  }
  const c = /^(.{2,64}?):\s(.+)$/.exec(seg);
  if (c && c[1].split(/\s+/).length <= 9 && !/[.!?]$/.test(c[1])) {
    return { kind: 'kv', label: c[1].trim(), value: c[2].trim() };
  }
  return { kind: 'text', text: seg };
}

function splitSources(text: string): { body: string; sources: string | null } {
  const m = /\s(Sources?):\s/.exec(text);
  if (!m) return { body: text, sources: null };
  return { body: text.slice(0, m.index).trim(), sources: text.slice(m.index + m[0].length).trim() };
}

/** Split on " - " outside curly or straight quotes; a dash must be followed by
 * a non-space so "a - b" in prose is kept when it is not a list. */
function splitInlineList(body: string): string[] {
  const segs: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '“') inQuote = true;
    else if (ch === '”') inQuote = false;
    else if (ch === '"') inQuote = !inQuote;
    if (!inQuote && ch === ' ' && body.slice(i, i + 3) === ' - ' && body[i + 3] !== undefined && body[i + 3] !== ' ') {
      segs.push(cur);
      cur = '';
      i += 2;
      continue;
    }
    cur += ch;
  }
  segs.push(cur);
  return segs;
}

function sentences(text: string): string[] {
  const out: string[] = [];
  const re = /[.!?]\s+(?=[A-Z0-9“"(])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out.push(text.slice(last, m.index + 1));
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out.map((s) => s.trim()).filter(Boolean);
}

function fromLines(statement: string): Brief | null {
  const lead: string[] = [];
  const items: string[] = [];
  let sources: string | null = null;
  let cur: number | null = null;
  for (const l of statement.split(/\r?\n/)) {
    const t = l.trim();
    if (!t) {
      cur = null;
      continue;
    }
    const s = /^Sources?:\s*(.*)$/i.exec(t);
    if (s) {
      sources = s[1];
      cur = null;
      continue;
    }
    const b = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(t);
    if (b) {
      items.push(b[1]);
      cur = items.length - 1;
      continue;
    }
    if (cur != null) {
      items[cur] += ' ' + t;
      continue;
    }
    lead.push(t);
  }
  if (!items.length && lead.length < 2) return null;
  const head = lead.shift() ?? '';
  return { lead: head, lines: [...lead, ...items].map(parseLine), sources, fromLineBreaks: true };
}

export function structure(statement: string): Brief {
  const src = (statement ?? '').trim();
  if (/\n/.test(src)) {
    const nl = fromLines(src);
    if (nl) return nl;
  }
  const text = src.replace(/\s+/g, ' ');
  const { body, sources } = splitSources(text);
  const segs = splitInlineList(body);
  const lead = (segs.shift() ?? '').trim();
  if (segs.length >= 2) return { lead, lines: segs.map(parseLine), sources, fromLineBreaks: false };
  if (segs.length === 1) return { lead, lines: [parseLine(segs[0])], sources, fromLineBreaks: false };
  const ss = sentences(lead);
  if (ss.length > 2) return { lead: ss[0], lines: ss.slice(1).map((t) => ({ kind: 'text', text: t })), sources, fromLineBreaks: false };
  return { lead, lines: [], sources, fromLineBreaks: false };
}
