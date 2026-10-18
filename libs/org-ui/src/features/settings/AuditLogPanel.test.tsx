// AuditLogPanel.test.tsx: the audit log reads as sentences and hides routine
// traffic by default (specs/20261018-ui-overhaul, FR-025, research R7, task T067).
// Server-rendered with the query cache seeded: no network, no jsdom. What it pins:
// the view's round trip through the address; the query the API is sent (routine is
// hidden unless "Show routine activity" is on); the four columns, with the request
// only in a tooltip; filters that apply on change (no Apply button); one Export
// menu; "Denied" in the danger tone; "No entries match this filter."
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { AuditLogEntry } from '../../api';
import { orgHost } from '../../host';
import {
  AuditLogPanel,
  auditFilterOf,
  isoToLocalInput,
  localInputToIso,
  readAuditViewFromUrl,
  writeAuditViewToUrl,
  type AuditView,
} from './AuditLogPanel';

const SLUG = 'acme';
const INCIDENT = '01a12c18-a23b-7ee3-92c4-d5ace69417ae';
const NOW = new Date().toISOString();

const entries: AuditLogEntry[] = [
  { id: 'a1', actorType: 'human', actorId: 'u1', actorDisplayName: 'Ada Example', action: 'POST', targetId: `/o/${SLUG}/incidents/${INCIDENT}/events`, outcome: 'allowed', occurredAt: NOW },
  { id: 'a2', actorType: 'human', actorId: 'u2', actorDisplayName: 'Grace Example', action: 'POST', targetId: `/o/${SLUG}/incidents/${INCIDENT}/edge/join`, outcome: 'denied', occurredAt: NOW },
  { id: 'a3', actorType: 'human', actorId: 'u1', actorDisplayName: 'Ada Example', action: 'signal.invoke', targetType: 'signal', targetId: 'cloudwatch:listMetrics', outcome: 'allowed', occurredAt: NOW },
  { id: 'a4', actorType: 'human', actorId: 'u1', actorDisplayName: 'Ada Example', action: 'audit.exported', targetType: 'organization', targetId: 't1', outcome: 'allowed', occurredAt: NOW },
];

function render(items: AuditLogEntry[] | null, filter: Record<string, unknown> = { routine: 'hide' }, nextCursor: string | null = null): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (items) client.setQueryData(['audit-log', SLUG, filter], { pages: [{ items, nextCursor }], pageParams: [null] });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AuditLogPanel slug={SLUG} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  writeAuditViewToUrl({ denied: false, showRoutine: false });
});

describe('the view and the address', () => {
  it('reads an empty address as: nothing filtered, routine hidden', () => {
    expect(readAuditViewFromUrl('')).toEqual({
      from: undefined,
      to: undefined,
      actorId: undefined,
      denied: false,
      incidentId: undefined,
      showRoutine: false,
    });
  });

  it('reads every filter back', () => {
    const view = readAuditViewFromUrl('from=2026-10-01T00%3A00%3A00.000Z&to=2026-10-02T00%3A00%3A00.000Z&actor=u1&outcome=denied&incident=i1&routine=show');
    expect(view).toEqual({
      from: '2026-10-01T00:00:00.000Z',
      to: '2026-10-02T00:00:00.000Z',
      actorId: 'u1',
      denied: true,
      incidentId: 'i1',
      showRoutine: true,
    });
  });

  it('only knows denied as an outcome, so an old outcome=allowed link opens unfiltered', () => {
    expect(readAuditViewFromUrl('outcome=allowed').denied).toBe(false);
  });

  it('round-trips through the host address', () => {
    const view: AuditView = { from: '2026-10-01T00:00:00.000Z', actorId: 'u1', denied: true, showRoutine: true };
    writeAuditViewToUrl(view);
    expect(readAuditViewFromUrl()).toEqual({ from: view.from, to: undefined, actorId: 'u1', denied: true, incidentId: undefined, showRoutine: true });
    writeAuditViewToUrl({ denied: false, showRoutine: false });
    expect(orgHost().readSearch()).toBe('');
  });
});

describe('auditFilterOf', () => {
  it('asks the server to hide routine traffic by default', () => {
    expect(auditFilterOf({ denied: false, showRoutine: false }).routine).toBe('hide');
  });

  it('leaves routine out of the query when it is to be shown', () => {
    expect(auditFilterOf({ denied: false, showRoutine: true }).routine).toBeUndefined();
  });

  it('maps Denied only to the outcome filter and carries the rest', () => {
    expect(auditFilterOf({ from: 'f', to: 't', actorId: 'u', incidentId: 'i', denied: true, showRoutine: false })).toEqual({
      from: 'f',
      to: 't',
      actorId: 'u',
      incidentId: 'i',
      outcome: 'denied',
      routine: 'hide',
    });
    expect(auditFilterOf({ denied: false, showRoutine: false }).outcome).toBeUndefined();
  });
});

describe('date inputs', () => {
  it('round-trips a local time through the input format', () => {
    const iso = '2026-10-17T10:30:00.000Z';
    expect(localInputToIso(isoToLocalInput(iso))).toBe(iso);
  });

  it('is empty for nothing and for nonsense', () => {
    expect(isoToLocalInput(undefined)).toBe('');
    expect(isoToLocalInput('nope')).toBe('');
    expect(localInputToIso('')).toBeUndefined();
    expect(localInputToIso('nope')).toBeUndefined();
  });
});

describe('AuditLogPanel', () => {
  const html = render(entries);

  it('describes each entry in words', () => {
    expect(html).toContain('Updated incident 01a12c18');
    expect(html).toContain('Read CloudWatch (listMetrics)');
    expect(html).toContain('Exported the audit log');
  });

  it('reads a denied entry as an attempt, with the Denied badge beside it', () => {
    expect(html).toContain('Tried to join a war room through an agent');
    expect(html).not.toContain('>Joined a war room through an agent<');
  });

  it('shows no raw verb, path or id as the entry, only inside its disclosure', () => {
    const closed = html.replace(/<\/summary>[\s\S]*?<\/details>/g, '</summary></details>');
    const visible = closed.replace(/<[^>]+>/g, ' ');
    expect(visible).not.toContain('/edge/join');
    expect(visible).not.toContain(INCIDENT);
    expect(visible).not.toMatch(/\bPOST\b/);
  });

  it('puts the exact request and time one keyboard step or tap away, not only in a tooltip', () => {
    // Four entries, four closed disclosures: the sentence is the summary (focusable, tappable).
    expect(html.match(/<details class="st-raw">/g)).toHaveLength(4);
    expect(html).not.toMatch(/<details[^>]*\bopen\b/);
    expect(html).toMatch(/<summary class="st-what">Updated incident 01a12c18<\/summary>/);
    // Inside: the exact time in the reader's format, then the exact method and path.
    const exact = new Date(NOW).toLocaleString();
    expect(html).toContain(`<div class="st-what">${exact}</div>`);
    expect(html).toContain(`<code>POST /incidents/${INCIDENT}/events</code>`);
    expect(html).toContain('<code>POST /incidents/' + INCIDENT + '/edge/join</code>');
    expect(html).toContain('<code>signal.invoke signal cloudwatch:listMetrics</code>');
  });

  it('gives the relative time its exact value as visually hidden text, for readers a tooltip never reaches', () => {
    const exact = new Date(NOW).toLocaleString();
    expect(html.match(/<span class="ds-table-sr">, /g)).toHaveLength(4);
    expect(html).toContain(`<span class="ds-table-sr">, ${exact}</span>`);
    // An entry with no time has nothing to add.
    const none = render([{ ...entries[0], occurredAt: undefined }]);
    expect(none).toContain('>Unknown<');
    expect(none).not.toContain('ds-table-sr">, ');
  });

  it('lets a row fill the Who filter, since the table shows names and the filter takes an id', () => {
    // Every entry that has an actor carries the action inside its disclosure; the anonymous one does not.
    expect(html.match(/>Show only this actor</g)).toHaveLength(4);
    const anonymous = render([{ ...entries[0], actorId: 'anonymous', actorDisplayName: undefined }]);
    expect(anonymous).not.toContain('Show only this actor');
    // Not part of the sentence: closed, it is not on the page's visible text.
    const closed = html.replace(/<\/summary>[\s\S]*?<\/details>/g, '</summary></details>');
    expect(closed).not.toContain('Show only this actor');
  });

  it('has the columns When, Who, What and Result', () => {
    for (const header of ['When', 'Who', 'What', 'Result']) expect(html).toContain(`>${header}</th>`);
    expect(html).not.toContain('>Actor</th>');
    expect(html).not.toContain('>Target</th>');
  });

  it('names people by display name and marks denied entries in the danger tone', () => {
    expect(html).toContain('Ada Example');
    expect(html).toContain('Grace Example');
    expect(html).toMatch(/ds-badge--danger[^>]*>Denied</);
    expect(html).toMatch(/ds-badge--success[^>]*>Allowed</);
  });

  it('shows the time relatively, with the date as a machine-readable value', () => {
    expect(html).toContain('Just now');
    expect(html).toContain(`dateTime="${NOW}"`);
  });

  it('has the filters Date range, Who, Denied only and Show routine activity, and no Apply button', () => {
    expect(html).toContain('Date range');
    expect(html).toContain('aria-label="From"');
    expect(html).toContain('aria-label="To"');
    expect(html).toContain('>Who<');
    expect(html).toContain('Denied only');
    expect(html).toContain('Show routine activity');
    expect(html).not.toContain('>Apply<');
    expect(html).not.toContain('Actor id');
    expect(html).not.toContain('Incident id');
    expect(html).not.toContain('>Outcome<');
  });

  it('has the two switches off by default', () => {
    expect((html.match(/role="switch" aria-checked="false"/g) ?? []).length).toBe(2);
  });

  it('has one Export menu and no separate CSV and JSON buttons', () => {
    expect((html.match(/aria-label="Export"/g) ?? []).length).toBe(1);
    expect(html).not.toContain('>Export CSV<');
    expect(html).not.toContain('>Export JSON<');
  });

  it('keeps the info button that says exports are logged', () => {
    expect(html).toContain('aria-label="About the audit log"');
  });

  it('has one table and no heading above level two', () => {
    expect((html.match(/<table/g) ?? []).length).toBe(1);
    expect(html).not.toMatch(/<h1[ >]/);
    expect(html).toContain('<h2 class="sh-title">Audit log</h2>');
  });

  it('says no entry matches when the list is empty', () => {
    expect(render([])).toContain('No entries match this filter.');
  });

  it('offers Load more only when there is another page', () => {
    expect(render(entries, { routine: 'hide' }, 'cursor')).toContain('>Load more<');
    expect(html).not.toContain('Load more');
  });

  it('turns the routine switch on from the address and asks for everything', () => {
    writeAuditViewToUrl({ denied: false, showRoutine: true });
    const shown = render(entries, {});
    expect(shown).toContain('Updated incident 01a12c18');
    expect((shown.match(/role="switch" aria-checked="true"/g) ?? []).length).toBe(1);
  });

  it('turns Denied only on from the address and queries denied entries', () => {
    writeAuditViewToUrl({ denied: true, showRoutine: false });
    const shown = render([entries[1]], { outcome: 'denied', routine: 'hide' });
    expect(shown).toContain('Tried to join a war room through an agent');
    expect((shown.match(/role="switch" aria-checked="true"/g) ?? []).length).toBe(1);
  });
});
