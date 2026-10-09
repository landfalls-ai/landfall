// MentionPicker.test.tsx — FR-012: the `@` query detection, the candidate
// list (Beacon always, people/agents/entities filtered), insertion, and the
// popover's rendering under react-dom/server.
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComposerMention } from './hooks/useComposer';
import {
  BEACON_MENTION,
  MENTION_PICKER_MAX,
  MentionPicker,
  activeMentions,
  insertMention,
  mentionCandidates,
  mentionQueryAt,
  stepIndex,
  type PlacedMention,
} from './MentionPicker';

describe('mentionQueryAt', () => {
  it('finds an @ at the start or after whitespace', () => {
    expect(mentionQueryAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionQueryAt('hi @Be', 6)).toEqual({ start: 3, query: 'Be' });
    expect(mentionQueryAt('line one\n@an', 12)).toEqual({ start: 9, query: 'an' });
  });
  it('ignores an @ inside a word or one already closed by whitespace', () => {
    expect(mentionQueryAt('mail me@example', 15)).toBeNull();
    expect(mentionQueryAt('@Beacon what', 12)).toBeNull();
    expect(mentionQueryAt('no mention', 10)).toBeNull();
  });
  it('only looks before the caret', () => {
    expect(mentionQueryAt('@Bea con', 4)).toEqual({ start: 0, query: 'Bea' });
  });
});

describe('mentionCandidates', () => {
  const source = {
    people: [{ id: 'u1', name: 'Ana' }, { id: 'u2', name: 'Ben' }],
    agents: [{ id: 'a1', name: "Ana's Claude Code" }],
    entities: [{ id: 'svc:checkout', name: 'checkout-service', kind: 'service' }],
  };

  it('always offers Beacon first for an empty query', () => {
    const out = mentionCandidates(source, '');
    expect(out[0]).toEqual(BEACON_MENTION);
    expect(out.map((m) => m.kind)).toEqual(['beacon', 'person', 'person', 'agent', 'entity']);
  });

  it('filters case-insensitively, prefix matches first within a group', () => {
    const out = mentionCandidates(source, 'an');
    expect(out.map((m) => m.name)).toEqual(['Ana', "Ana's Claude Code"]);
    expect(mentionCandidates(source, 'BEA').map((m) => m.name)).toEqual(['Beacon']);
    expect(mentionCandidates(source, 'check').map((m) => m.kind)).toEqual(['entity']);
  });

  it('entities default to none and the list is capped', () => {
    expect(mentionCandidates({ people: source.people }, '').map((m) => m.kind)).toEqual(['beacon', 'person', 'person']);
    const many = { people: Array.from({ length: 20 }, (_, i) => ({ id: `u${i}`, name: `Person ${i}` })) };
    expect(mentionCandidates(many, '')).toHaveLength(MENTION_PICKER_MAX);
  });
});

describe('insertMention / activeMentions / stepIndex', () => {
  it('replaces the open @query with @Name and a trailing space', () => {
    const out = insertMention('hi @Be there', 3, BEACON_MENTION);
    expect(out.text).toBe('hi @Beacon  there');
    expect(out.caret).toBe('hi @Beacon '.length);
  });

  // BLOCKING 5 (2026-09-21 review): the caret can sit mid-token — arrow-keyed
  // left inside an open query — while the picker is still open on the
  // BACKWARD-only query `mentionQueryAt` derives. `insertMention` must still
  // consume the whole `@`-token, not just the part behind the caret.
  it('consumes the WHOLE @-token even when the caret sits before its end', () => {
    // Text is "@Ali" in full; the caret (not itself an insertMention input)
    // sits after "Al", so mentionQueryAt would derive `query: 'Al'` — but the
    // trailing "i" is still part of the same token and must not survive.
    const out = insertMention('@Ali', 0, { kind: 'person', id: 'u1', name: 'Alice' });
    expect(out.text).toBe('@Alice ');
    expect(out.caret).toBe('@Alice '.length);
  });

  it('stops the token at the next whitespace, wherever the caret was', () => {
    const out = insertMention('hi @Ali there', 3, { kind: 'person', id: 'u1', name: 'Alice' });
    expect(out.text).toBe('hi @Alice  there');
  });

  // BLOCKING 4 (2026-09-21 review): activeMentions now validates each placed
  // mention at its OWN recorded span, not a global substring search.
  describe('activeMentions (position-tracked, BLOCKING 4)', () => {
    const alice1: ComposerMention = { kind: 'person', id: 'u1', name: 'Alice' };
    const alice2: ComposerMention = { kind: 'agent', id: 'u2', name: 'Alice' };

    it('keeps only mentions still live at their own span, deduped once each', () => {
      const text = '@Beacon and @Ana';
      const ana = { kind: 'person' as const, id: 'u1', name: 'Ana' };
      const placed: PlacedMention[] = [
        { mention: BEACON_MENTION, start: 0 },
        { mention: ana, start: 12 },
        { mention: ana, start: 12 },
      ];
      expect(activeMentions(text, placed)).toEqual([BEACON_MENTION, ana]);
      expect(activeMentions('nothing left', [{ mention: BEACON_MENTION, start: 0 }])).toEqual([]);
    });

    it('a stale mention is dropped, never reattached to unrelated text that happens to contain the same @Name', () => {
      // Pick Alice at position 0 in "@Alice ", then the draft is cleared and
      // replaced with an unrelated sentence that happens to contain the
      // literal substring "@Alice" at a DIFFERENT position.
      const placedAtOriginalSpot: PlacedMention[] = [{ mention: alice1, start: 0 }];
      const pastedText = 'sorry, meant to ask @Alice about the deploy';
      // The recorded span (0..6) no longer holds "@Alice" in the new text.
      expect(activeMentions(pastedText, placedAtOriginalSpot)).toEqual([]);
    });

    it('two candidates sharing a display name resolve by their own span, not whichever the substring search found first', () => {
      const text = 'ping @Alice and also @Alice';
      const placed: PlacedMention[] = [
        { mention: alice1, start: 5 }, // "ping @Alice"
        { mention: alice2, start: 21 }, // "and also @Alice"
      ];
      expect(activeMentions(text, placed)).toEqual([alice1, alice2]);
    });
  });

  it('wraps in both directions', () => {
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(5, 1, 0)).toBe(0);
  });
});

describe('<MentionPicker>', () => {
  it('renders options with the active one selected, nothing when empty', () => {
    const html = renderToStaticMarkup(
      <MentionPicker candidates={mentionCandidates({ people: [{ id: 'u1', name: 'Ana' }] }, '')} activeIndex={1} onPick={() => undefined} />,
    );
    expect(html).toContain('role="listbox"');
    expect(html).toContain('@Beacon');
    expect(html).toContain('@Ana');
    expect(html).toContain('investigator');
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toMatch(/is-active[^>]*>[^<]*<span class="wr-mention-name">@Ana/);
    expect(renderToStaticMarkup(<MentionPicker candidates={[]} activeIndex={0} onPick={() => undefined} />)).toBe('');
  });
});
