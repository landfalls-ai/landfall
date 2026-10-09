// statement.ts — a claim's words, twice (spec 20260929-230000-finding-text-timeline,
// FR-018, FR-019; senior review findings 1, 2 and 12).
//
// `statement` is the one-line form every existing reader relies on (the CLI
// brief line, the stakeholder update's Cause line, the on-call bridge, the
// postmortem's sentences): control characters to spaces, whitespace
// collapsed, at most 2,000 characters, and now a visible "…" when cut.
//
// `statementText` is the same words as their author wrote them, line breaks
// kept, at most 4,000 characters, stored ONLY when it differs from
// `statement`. It is deliberately not called `text`: several readers already
// take `p.text ?? p.statement`, two of them agent-facing, and would have
// switched to the long form silently.
//
// Applied inside `stagedEvent`, so every writer of `claim.staged` gets both,
// including Beacon's hypothesis claims, which bypass AdmissionService.stage().

export const STATEMENT_MAX = 2_000;
export const STATEMENT_TEXT_MAX = 4_000;

function cut(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/** The one-line statement: what `sanitizeText(…, 2000)` produced, plus an
 * ellipsis when it had to cut. */
export function flattenStatement(raw: unknown): string {
  const s = String(raw ?? '')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cut(s, STATEMENT_MAX);
}

/** The statement with its line breaks: other control characters removed,
 * spaces collapsed within a line, at most one blank line in a row. */
export function keepLines(raw: unknown): string {
  const s = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0B-\x1F\x7F]/g, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cut(s, STATEMENT_TEXT_MAX);
}

export function splitStatement(raw: unknown): { statement: string; statementText?: string } {
  const statement = flattenStatement(raw);
  const kept = keepLines(raw);
  return kept && kept !== statement ? { statement, statementText: kept } : { statement };
}
