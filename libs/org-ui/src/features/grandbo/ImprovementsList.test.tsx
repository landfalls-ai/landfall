// ImprovementsList.test.tsx: what the reviews recommend, tracked and never
// applied (feature 20261002-second-brain-learning-cycle, User Story 5).
//
// specs/20261018-ui-overhaul (T074): a table by priority. A row is a done check,
// the title with its kind chip and InfoTip, a one-line "Done when" and the owner;
// a row opens a side panel; Edit and Dismiss are in the row menu. A string render
// shows the menus, the popovers and the tooltips closed, so the side panel is
// asserted through `initialOpenId` and `initialEditingId`.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { IMPROVEMENTS_NOTE, ImprovementPanel, ImprovementsList, ImprovementsListView, KIND_MEANING, StatusChips, groupByPriority, validLinkUrl } from './ImprovementsList';
import { IMPROVEMENTS, IMPROVEMENT_DONE, INC_47, POOL } from './learning.fixtures';

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('<ImprovementsListView> open', () => {
  const html = renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={IMPROVEMENTS} onUpdate={async () => undefined} />);

  it('says Landfall tracks these and never applies a change, in one short line and no lead paragraph', () => {
    expect(html).toContain(IMPROVEMENTS_NOTE);
    expect(IMPROVEMENTS_NOTE).toBe('Landfall tracks these and never applies a change.');
    expect(html).not.toContain('What the learning reviews recommend');
  });

  it('groups by priority, highest first, with a count, one table each', () => {
    const p1 = html.indexOf('aria-label="Priority 1"');
    const p2 = html.indexOf('aria-label="Priority 2"');
    const p3 = html.indexOf('aria-label="Priority 3"');
    expect(p1).toBeGreaterThan(-1);
    expect(p1).toBeLessThan(p2);
    expect(p2).toBeLessThan(p3);
    expect((html.match(/<table /g) ?? []).length).toBe(3);
    expect((html.match(/class="ds-table-row"/g) ?? []).length).toBe(4);
  });

  it('each row shows its kind with an InfoTip, its title, its end state and its owner', () => {
    expect(html).toContain('>Prevent<');
    expect(html).toContain('aria-label="What Prevent means"');
    expect(html).toContain('aria-label="What Detect means"');
    expect(html).toContain('aria-label="What Investigate means"');
    expect(html).toContain('<button type="button" class="sb-imp-open">Refuse to start checkout-api with a pool size of zero</button>');
    expect(html).toContain('A deploy with DB_POOL_SIZE unset or zero fails validation before any pod starts.');
    expect(html).toContain('class="sb-imp-owner">Checkout team<');
    expect(KIND_MEANING.prevent).toBe('Stop it from happening again.');
  });

  it('shows nobody-yet and no-link-yet as nothing but a dash, and never in words', () => {
    expect(html).not.toContain('nobody yet');
    expect(html).not.toContain('no link yet');
    expect(html).not.toContain('Tracker');
    // A row without an owner has a dash, and says so to a screen reader.
    expect(html).toContain('<span aria-hidden="true" class="sb-dash">-</span><span class="sb-sr">No owner</span>');
  });

  it('puts the source, the owner form and the tracker link in the side panel, not in the row', () => {
    expect(html).not.toContain(`incident=${INC_47.incidentId}`);
    expect(html).not.toContain(POOL.title);
    expect(html).not.toContain('>Edit<');
  });

  it('has a done check on each row, and a menu with Edit and Dismiss (closed here), and nothing that applies a change', () => {
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(4);
    expect(html).toContain('aria-label="Mark done: Refuse to start checkout-api with a pool size of zero"');
    expect(html).not.toContain('checked');
    // The menu is named for its row and closed.
    expect((html.match(/aria-label="Actions for [^"]+"/g) ?? []).length).toBe(4);
    expect(html).toContain('aria-label="Actions for Refuse to start checkout-api with a pool size of zero"');
    expect(html).not.toContain('role="menu"');
    expect(html).not.toMatch(/>(Apply|Run|Execute|Approve)[ <]/);
  });

  it('keeps at most two controls inline in a row besides its title: the done check and the menu', () => {
    const start = html.indexOf('<tr class="ds-table-row"');
    const row = html.slice(start, html.indexOf('</tr>', start));
    expect((row.match(/type="checkbox"/g) ?? []).length).toBe(1);
    expect((row.match(/aria-haspopup="menu"/g) ?? []).length).toBe(1);
  });

  it('carries no em dash and no arrow', () => {
    expect(html).not.toMatch(/[–—←→]/);
  });
});

describe('<StatusChips>', () => {
  it('is a single choice among open, done and dismissed with the current one pressed', () => {
    const html = renderToStaticMarkup(<StatusChips status="open" />);
    expect(html).toContain('aria-label="Which improvements to show"');
    expect(html).toMatch(/aria-pressed="true">Open</);
    expect(html).toMatch(/aria-pressed="false">Done</);
    expect(html).toMatch(/aria-pressed="false">Dismissed</);
  });

  it('the filter button says which status is shown once it is not the default', () => {
    const open = renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={[]} />);
    expect(open).toMatch(/>Filter<\/button>/);
    const done = renderToStaticMarkup(<ImprovementsListView slug="acme" status="done" items={[]} />);
    expect(done).toMatch(/>Filter: Done<\/button>/);
  });
});

describe('<ImprovementsListView> side panel', () => {
  const view = (over: Partial<Parameters<typeof ImprovementsListView>[0]> = {}): string =>
    renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={IMPROVEMENTS} onUpdate={async () => undefined} {...over} />);

  it('a row that is opened shows the owner, the tracker link, the priority and where it came from', () => {
    const html = view({ initialOpenId: 'imp-1' });
    expect(html).toContain('role="dialog"');
    expect(text(html)).toContain('Done when A deploy with DB_POOL_SIZE unset or zero fails validation before any pod starts.');
    expect(text(html)).toContain('Owner Checkout team');
    expect(html).toContain('href="https://tracker.example.com/CHK-812" target="_blank" rel="noopener noreferrer"');
    expect(text(html)).toContain('Priority Priority 1');
    // The source: its lesson links to its thought on the incident memory page.
    expect(html).toContain(`href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;thought=${POOL.id}"`);
    expect(html).toContain(POOL.title);
    expect(html).toContain('>Edit</button>');
    expect(html).not.toContain('nobody yet');
  });

  it('with no owner and no link the panel shows dashes, not words', () => {
    const html = view({ initialOpenId: 'imp-2' });
    expect(html).not.toContain('nobody yet');
    expect(html).not.toContain('no link yet');
    expect(html).toContain('<span class="sb-sr">No owner</span>');
    expect(html).toContain('<span class="sb-sr">No link</span>');
  });

  it('the edit form has owner, tracker link and priority, and saves', () => {
    const html = view({ initialEditingId: 'imp-1' });
    expect(html).toContain('value="Checkout team"');
    expect(html).toContain('value="https://tracker.example.com/CHK-812"');
    expect(html).toContain('Link to your tracker');
    expect(html).toContain('>Priority 2</option>');
    expect(html).toContain('>Save</button>');
    expect(html).toContain('>Cancel</button>');
  });

  it('a link that is not http or https is refused in words, and Save is off', () => {
    const bad = { ...IMPROVEMENTS[0], linkUrl: 'tracker.example.com/1' };
    const html = renderToStaticMarkup(
      <ImprovementPanel slug="acme" item={bad} open editing busy={false} failure={null} canUpdate onClose={() => undefined} onEdit={() => undefined} onSave={() => undefined} />,
    );
    expect(html).toContain('A link has to start with http:// or https://.');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toMatch(/<button type="button" class="ds-btn ds-btn--primary ds-btn--sm" disabled="">Save<\/button>/);
  });

  it('a failed save is told in the panel', () => {
    const html = renderToStaticMarkup(
      <ImprovementPanel slug="acme" item={IMPROVEMENTS[0]} open editing busy={false} failure={new Error('forbidden')} canUpdate onClose={() => undefined} onEdit={() => undefined} onSave={() => undefined} />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('You do not have access to this.');
  });

  it('a done improvement says who marked it and when, has its check on, and can be reopened from the menu', () => {
    const list = view({ status: 'done', items: [IMPROVEMENT_DONE] });
    expect(list).toMatch(/class="sb-imp-check"[^>]*checked=""/);
    const html = view({ status: 'done', items: [IMPROVEMENT_DONE], initialOpenId: 'imp-5' });
    expect(html).toContain('Marked done by Dana Ops on ');
  });

  it('without a way to update there is no check, no menu and no Edit', () => {
    const html = renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={IMPROVEMENTS} initialOpenId="imp-1" />);
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).not.toContain('>Edit<');
  });
});

describe('<ImprovementsListView> other states', () => {
  it('empty, per filter', () => {
    expect(renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={[]} />)).toContain('No open improvements. One appears here when a learning review recommends it.');
    expect(renderToStaticMarkup(<ImprovementsListView slug="acme" status="done" items={[]} />)).toContain('Nothing marked done yet.');
    expect(renderToStaticMarkup(<ImprovementsListView slug="acme" status="dismissed" items={[]} />)).toContain('Nothing dismissed.');
  });

  it('loading and failure', () => {
    expect(renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" isLoading />)).toContain('aria-hidden="true"');
    const failed = renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" error={new Error('forbidden')} />);
    expect(failed).toContain('You do not have access to this.');
    // The note stays, so the page still says what this list is.
    expect(failed).toContain(IMPROVEMENTS_NOTE);
  });

  it('draws its controls in the page toolbar when given one, and in its own row when not', () => {
    const inToolbar = renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={[]} toolbar={(controls) => <div className="the-toolbar">{controls}</div>} />);
    expect(inToolbar).toContain('<div class="the-toolbar">');
    expect(inToolbar).not.toContain('sb-subbar');
    expect(renderToStaticMarkup(<ImprovementsListView slug="acme" status="open" items={[]} />)).toContain('<div class="sb-subbar">');
  });
});

describe('<ImprovementsList>', () => {
  it('draws the open improvements the query holds', () => {
    const client = new QueryClient();
    client.setQueryData(['improvements', 'acme', 'open'], IMPROVEMENTS);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ImprovementsList slug="acme" />
      </QueryClientProvider>,
    );
    expect((html.match(/class="ds-table-row"/g) ?? []).length).toBe(4);
  });
});

describe('helpers', () => {
  it('a tracker link has to be http or https; empty clears it', () => {
    expect(validLinkUrl('https://tracker.example.com/1')).toBe(true);
    expect(validLinkUrl('http://tracker.example.com/1')).toBe(true);
    expect(validLinkUrl('')).toBe(true);
    expect(validLinkUrl('javascript:alert(1)')).toBe(false);
    expect(validLinkUrl('tracker.example.com/1')).toBe(false);
  });

  it('groups by priority and leaves out empty groups', () => {
    const groups = groupByPriority(IMPROVEMENTS.filter((i) => i.priority !== 'p2'));
    expect(groups.map((g) => g.priority)).toEqual(['p1', 'p3']);
    expect(groups[0].items).toHaveLength(2);
  });
});
