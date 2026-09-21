// MentionPicker — feature 20260921-101054 (US2, T027, FR-012). Typing `@` in
// the composer opens this popover over the people present, the investigator
// (Beacon, always offered), the joined agents and — once US3 wires them —
// components, repositories and sources (`entities`, empty by default). Arrow
// keys move, Enter/Tab pick; the composer owns the keyboard (this component is
// a pure view of `query` + `activeIndex`, so it renders under react-dom/server
// and its selection logic is testable without a DOM).
import React from 'react';
import type { ComposerMention } from './hooks/useComposer';

export interface MentionCandidateSource {
  people?: Array<{ id: string; name: string }>;
  agents?: Array<{ id: string; name: string }>;
  /** US3 (FR-012): components, repositories, sources. Empty by default. */
  entities?: Array<{ id: string; name: string; kind?: string }>;
}

/** The investigator is always a candidate (FR-012, FR-021). */
export const BEACON_MENTION: ComposerMention = { kind: 'beacon', id: 'beacon', name: 'Beacon' };

export const MENTION_PICKER_MAX = 8;

/**
 * Finds an open `@query` at the caret: the nearest `@` before `caret` that
 * starts the text or follows whitespace, with no whitespace between it and
 * the caret. Returns the index of the `@` and the query typed so far, or
 * null when the caret is not inside a mention.
 */
export function mentionQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const upto = text.slice(0, Math.max(0, Math.min(caret, text.length)));
  const at = upto.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(upto[at - 1])) return null;
  const query = upto.slice(at + 1);
  if (/\s/.test(query)) return null;
  return { start: at, query };
}

/**
 * The candidates for `query`, Beacon first, then people, agents, entities,
 * each filtered by a case-insensitive name match (prefix matches sort before
 * substring matches within a group) and capped at `MENTION_PICKER_MAX`.
 */
export function mentionCandidates(source: MentionCandidateSource, query: string): ComposerMention[] {
  const q = query.trim().toLowerCase();
  const groups: ComposerMention[][] = [
    [BEACON_MENTION],
    (source.people ?? []).map((p) => ({ kind: 'person' as const, id: p.id, name: p.name })),
    (source.agents ?? []).map((a) => ({ kind: 'agent' as const, id: a.id, name: a.name })),
    (source.entities ?? []).map((e) => ({ kind: 'entity' as const, id: e.id, name: e.name })),
  ];
  const out: ComposerMention[] = [];
  for (const group of groups) {
    const matched = group.filter((m) => m.name.toLowerCase().includes(q));
    matched.sort((a, b) => {
      const ap = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bp = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      return ap - bp;
    });
    for (const m of matched) {
      if (!out.some((o) => o.kind === m.kind && o.id === m.id)) out.push(m);
    }
  }
  return out.slice(0, MENTION_PICKER_MAX);
}

/**
 * Inserts `@Name ` in place of the open `@query` at `start`; returns the new
 * text and where the caret should land.
 */
export function insertMention(
  text: string,
  start: number,
  query: string,
  mention: ComposerMention,
): { text: string; caret: number } {
  const before = text.slice(0, start);
  const after = text.slice(start + 1 + query.length);
  const inserted = `@${mention.name} `;
  return { text: `${before}${inserted}${after}`, caret: before.length + inserted.length };
}

/** The mentions whose `@Name` still appears in the text at send time. */
export function activeMentions(text: string, mentions: readonly ComposerMention[]): ComposerMention[] {
  const seen = new Set<string>();
  return mentions.filter((m) => {
    const k = `${m.kind}:${m.id}`;
    if (seen.has(k) || !text.includes(`@${m.name}`)) return false;
    seen.add(k);
    return true;
  });
}

/** Moves the active index by `delta`, wrapping. */
export function stepIndex(index: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((index + delta) % length) + length) % length;
}

const KIND_LABEL: Record<ComposerMention['kind'], string> = {
  beacon: 'investigator',
  person: 'person',
  agent: 'agent',
  entity: 'entity',
};

interface MentionPickerProps {
  candidates: ComposerMention[];
  activeIndex: number;
  onPick: (mention: ComposerMention) => void;
  onHover?: (index: number) => void;
}

export function MentionPicker({ candidates, activeIndex, onPick, onHover }: MentionPickerProps): React.ReactElement | null {
  if (candidates.length === 0) return null;
  return (
    <div className="wr-mention-picker" role="listbox" aria-label="Mention">
      {candidates.map((m, i) => (
        <button
          type="button"
          key={`${m.kind}:${m.id}`}
          role="option"
          aria-selected={i === activeIndex}
          className={`wr-mention-option${i === activeIndex ? ' is-active' : ''}`}
          onMouseDown={(e) => {
            // mousedown, not click: keep the textarea focused through the pick.
            e.preventDefault();
            onPick(m);
          }}
          onMouseEnter={() => onHover?.(i)}
        >
          <span className="wr-mention-name">@{m.name}</span>
          <span className="wr-mention-kind">{KIND_LABEL[m.kind]}</span>
        </button>
      ))}
    </div>
  );
}
