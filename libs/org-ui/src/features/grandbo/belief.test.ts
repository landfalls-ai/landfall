// belief.test.ts: the words and defaults a person reads about a thought.
import type { GrandboEntry } from '../../api';
import {
  countsSentence,
  formatDuration,
  friendlyDate,
  historyActor,
  historyLabel,
  incidentName,
  incidentsLabel,
  isRetired,
  learned,
  newestFirst,
  relationWords,
  showsPreviousText,
  summaryWithoutTitle,
  useOutcomeLabel,
  withQuery,
} from './belief';

function entry(over: Partial<GrandboEntry> = {}): GrandboEntry {
  return {
    id: 'e1',
    subjectType: 'service',
    subjectKey: 'checkout',
    tags: [],
    title: 'A thought',
    summary: 'A summary.',
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIncidents: [],
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...over,
  };
}

describe('learned (defaults for a server that sends none of the learning fields)', () => {
  it('reads as a fact and a seedling with nothing counted', () => {
    expect(learned(entry())).toEqual({
      kind: 'fact',
      lens: null,
      maturity: 'seedling',
      incidents: 0,
      uses: { total: 0, helped: 0, wrong: 0 },
      contested: false,
      evidenceCount: 0,
      humanCorrected: false,
      supersededBy: null,
      lastConfirmedAt: null,
    });
  });

  it('counts source incidents when the server sent no corroboration count', () => {
    const e = entry({ sourceIncidents: [{ incidentId: 'a', incidentDisplayId: 'ACME-1' }, { incidentId: 'b', incidentDisplayId: 'ACME-2' }] });
    expect(learned(e).incidents).toBe(2);
  });

  it('a downgraded thought with no maturity is retired, the server rule', () => {
    expect(learned(entry({ status: 'downgraded' })).maturity).toBe('retired');
    expect(isRetired(entry({ status: 'downgraded' }))).toBe(true);
    expect(isRetired(entry())).toBe(false);
  });

  it('takes what the server sends', () => {
    const l = learned(
      entry({ kind: 'lesson', lens: 'stability', maturity: 'established', corroborations: 3, uses: { total: 4, helped: 2, wrong: 1 }, contested: true, evidenceCount: 5, humanCorrected: true, supersededBy: 'e9', lastConfirmedAt: '2026-10-01T00:00:00.000Z' }),
    );
    expect(l).toEqual({
      kind: 'lesson',
      lens: 'stability',
      maturity: 'established',
      incidents: 3,
      uses: { total: 4, helped: 2, wrong: 1 },
      contested: true,
      evidenceCount: 5,
      humanCorrected: true,
      supersededBy: 'e9',
      lastConfirmedAt: '2026-10-01T00:00:00.000Z',
    });
  });

  it('ignores a maturity or a lens it does not know', () => {
    const l = learned(entry({ maturity: 'ancient' as never, lens: 'cost' as never }));
    expect(l.maturity).toBe('seedling');
    expect(l.lens).toBeNull();
  });
});

describe('sentences', () => {
  it('counts read as one sentence, singular and plural', () => {
    expect(countsSentence(entry({ corroborations: 1, uses: { total: 1, helped: 1, wrong: 0 } }))).toBe('Rests on 1 incident, used 1 time, helped 1, wrong 0.');
    expect(countsSentence(entry({ corroborations: 3, uses: { total: 4, helped: 2, wrong: 1 } }))).toBe('Rests on 3 incidents, used 4 times, helped 2, wrong 1.');
    expect(countsSentence(entry())).toBe('Rests on 0 incidents, used 0 times, helped 0, wrong 0.');
  });

  it('a list row says how many incidents, or that a person added it', () => {
    expect(incidentsLabel(entry({ corroborations: 2 }))).toBe('2 incidents');
    expect(incidentsLabel(entry({ corroborations: 1 }))).toBe('1 incident');
    expect(incidentsLabel(entry({ createdByName: 'Dana' }))).toBe('added by hand');
  });

  it('relations read both ways', () => {
    expect(relationWords('contradicts', 'out')).toBe('contradicts');
    expect(relationWords('contradicts', 'in')).toBe('contradicted by');
    expect(relationWords('replaces', 'in')).toBe('replaced by');
    expect(relationWords('confirms', 'in')).toBe('confirmed by');
    expect(relationWords('refines', 'out')).toBe('refines');
  });

  it('history kinds read as words, never as machine names', () => {
    expect(historyLabel('memory.entry.created')).toBe('Learned');
    expect(historyLabel('memory.entry.corroborated')).toBe('Supported again');
    expect(historyLabel('memory.entry.downgraded')).toBe('Retired');
    expect(historyLabel('memory.entry.something_new')).toBe('Changed');
    expect(showsPreviousText('memory.entry.revised')).toBe(true);
    expect(showsPreviousText('memory.entry.corrected')).toBe(true);
    expect(showsPreviousText('memory.entry.corroborated')).toBe(false);
  });

  it('a history actor is a name, the second brain, or nothing; never an id', () => {
    expect(historyActor('Dana Ops')).toBe('Dana Ops');
    expect(historyActor('system')).toBe('the second brain');
    // The learning pass under its other names.
    for (const name of ['Learning pass', 'learning-pass', 'org-learning', 'org_learning', 'learning', 'Learning service', 'second brain']) {
      expect(historyActor(name)).toBe('the second brain');
    }
    // A person whose name happens to contain the word is still a person.
    expect(historyActor('Dana Learning')).toBe('Dana Learning');
    expect(historyActor('019fb74a-99e5-7c32-8ef5-3151b77c87c4')).toBeNull();
    expect(historyActor('')).toBeNull();
  });

  it('a use outcome reads as words', () => {
    expect(useOutcomeLabel('helped')).toBe('helped');
    expect(useOutcomeLabel('did_not_apply')).toBe('did not apply');
    expect(useOutcomeLabel('wrong')).toBe('was wrong');
    expect(useOutcomeLabel(null)).toBe('no outcome recorded yet');
  });

  it('an incident is named by display id and title, and an old one by a short id', () => {
    expect(incidentName('ACME-12', 'x', 'Checkout 5xx')).toBe('ACME-12: Checkout 5xx');
    expect(incidentName('ACME-12', 'x', null)).toBe('ACME-12');
    expect(incidentName(null, '01a06c20-7487-79b1-8ce8-f51987570dbc')).toBe('Incident 01a06c20');
  });
});

describe('formatDuration', () => {
  it('reads as a compact figure at every scale', () => {
    expect(formatDuration(45_000)).toBe('45 s');
    expect(formatDuration(12 * 60_000)).toBe('12 min');
    expect(formatDuration(65 * 60_000)).toBe('1 h 05 min');
    expect(formatDuration(51 * 3_600_000)).toBe('2 d 3 h');
  });
  it('a stage that was not measured has no figure', () => {
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(undefined)).toBeNull();
    expect(formatDuration(-1)).toBeNull();
  });
});

describe('small helpers', () => {
  it('friendlyDate is empty for nothing and for nonsense', () => {
    expect(friendlyDate(null)).toBe('');
    expect(friendlyDate('nonsense')).toBe('');
    expect(friendlyDate('2026-09-12T10:00:00.000Z', 'en-US')).toBe('Sep 12, 2026');
  });

  it('newestFirst sorts by time then sequence and leaves the input alone', () => {
    const rows = [
      { at: '2026-09-01T00:00:00.000Z', seq: 1 },
      { at: '2026-09-03T00:00:00.000Z', seq: 3 },
      { at: '2026-09-03T00:00:00.000Z', seq: 4 },
    ];
    expect(newestFirst(rows).map((r) => r.seq)).toEqual([4, 3, 1]);
    expect(rows.map((r) => r.seq)).toEqual([1, 3, 4]);
  });

  it('withQuery appends page state to either host route shape', () => {
    expect(withQuery('/?org=1&slug=acme&tab=grandbo', { thought: 'e 1' })).toBe('/?org=1&slug=acme&tab=grandbo&thought=e%201');
    expect(withQuery('landfall-edge://grandbo', { view: 'improvements' })).toBe('landfall-edge://grandbo?view=improvements');
    expect(withQuery('/?a=1', { view: undefined })).toBe('/?a=1');
  });
});

describe('summaryWithoutTitle (a list row does not say its title twice)', () => {
  it('a summary that is only the title says nothing more', () => {
    const t = 'WALKTHROUGH T048 finding: connection pool saturated on checkout-api';
    expect(summaryWithoutTitle(entry({ title: t, summary: t }))).toBe('');
  });

  it('drops the first sentence when the title is its first words, cut short with an ellipsis', () => {
    const e = entry({
      title: 'Checkout origin crash loop confirmed from 09:23\u201309:31 UTC: web-edge-origin-1 an\u2026',
      summary: 'Checkout origin crash loop confirmed from 09:23\u201309:31 UTC: web-edge-origin-1 and -2 began failing at 09:23; hosts -3 and -4 joined at 09:29. All affected hosts run checkout v2.3.1 with DB_POOL_MAX=0, so startup fails.',
    });
    expect(summaryWithoutTitle(e)).toBe('All affected hosts run checkout v2.3.1 with DB_POOL_MAX=0, so startup fails.');
  });

  it('does not split a sentence inside a version number or a time', () => {
    const e = entry({ title: 'Pool size zero on v2.3.1 at 09:23', summary: 'Pool size zero on v2.3.1 at 09:23. The pool never opens.' });
    expect(summaryWithoutTitle(e)).toBe('The pool never opens.');
  });

  it('keeps a summary whose first sentence says something else', () => {
    const e = entry({ title: 'The canary gate only checks global 5xx', summary: 'Regional errors never trip it. A bad config reached one region for 11 minutes.' });
    expect(summaryWithoutTitle(e)).toBe(e.summary);
  });

  it('is empty for no summary and unchanged for no title', () => {
    expect(summaryWithoutTitle(entry({ summary: '' }))).toBe('');
    expect(summaryWithoutTitle(entry({ title: '', summary: 'Only a summary.' }))).toBe('Only a summary.');
  });
});
