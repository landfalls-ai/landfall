// MentionPicker.test.tsx — FR-012: the `@` query detection, the candidate
// list (Beacon always, people/agents/entities filtered), insertion, and the
// popover's rendering under react-dom/server.
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BEACON_MENTION,
  MENTION_PICKER_MAX,
  MentionPicker,
  activeMentions,
  insertMention,
  mentionCandidates,
  mentionQueryAt,
  stepIndex,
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
    const out = insertMention('hi @Be there', 3, 'Be', BEACON_MENTION);
    expect(out.text).toBe('hi @Beacon  there');
    expect(out.caret).toBe('hi @Beacon '.length);
  });
  it('keeps only mentions still present in the text, once each', () => {
    const ana = { kind: 'person' as const, id: 'u1', name: 'Ana' };
    expect(activeMentions('@Beacon and @Ana', [BEACON_MENTION, ana, ana])).toEqual([BEACON_MENTION, ana]);
    expect(activeMentions('nothing left', [BEACON_MENTION])).toEqual([]);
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
