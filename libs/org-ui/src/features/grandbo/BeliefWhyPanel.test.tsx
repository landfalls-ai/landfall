// BeliefWhyPanel.test.tsx: a thought explains itself (feature
// 20261002-second-brain-learning-cycle, User Story 3). String-rendered, no
// jsdom, like the rest of this lib; the fixtures follow contracts/rest.md.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { BeliefWhyPanel, BeliefWhyView, LEGACY_NOTE, RETIRE_REASON_MAX } from './BeliefWhyPanel';
import { CANARY, DEPENDS, INC_41, NAT, NAT_DETAIL, OLD_CANARY, POOL, POOL_DETAIL } from './learning.fixtures';

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('<BeliefWhyView> for a learned lesson', () => {
  const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} detail={POOL_DETAIL} canAdminister={false} onOpenThought={() => undefined} />);

  it('leads with the claim, then how far to trust it', () => {
    expect(html).toContain(`<h2 class="sb-why-title">${POOL.title}</h2>`);
    expect(html).toContain(POOL.summary);
    expect(html).toContain('sb-pill--established');
    expect(html).toContain('>Established<');
    expect(html).toContain('>Stability<');
    expect(html.indexOf(POOL.title)).toBeLessThan(html.indexOf('>Established<'));
    expect(html).not.toContain('>contested<');
  });

  it('says why: the reasoning, then each finding quoted with its incident and date', () => {
    expect(html).toContain('Why incident memory believes this');
    expect(html).toContain(POOL_DETAIL.reasoning as string);
    expect((html.match(/<blockquote>/g) ?? []).length).toBe(4);
    expect(html).toContain('DB_POOL_SIZE from 20 to 0');
    // The incident is a link to its room, named by display id and title.
    expect(html).toContain(`href="/?warroom=1&amp;slug=acme&amp;incident=${INC_41.incidentId}"`);
    expect(html).toContain('ACME-41: Checkout 5xx after a config change');
    expect(html).toContain('<time dateTime="2026-09-12T10:21:00.000Z">');
    expect(html.indexOf('Why incident memory believes this')).toBeLessThan(html.indexOf(POOL_DETAIL.reasoning as string));
    expect(html.indexOf(POOL_DETAIL.reasoning as string)).toBeLessThan(html.indexOf('<blockquote>'));
  });

  it('shows withdrawn evidence as withdrawn, never hides it', () => {
    expect((html.match(/sb-quote--withdrawn/g) ?? []).length).toBe(1);
    expect((html.match(/>withdrawn</g) ?? []).length).toBe(1);
    expect(html).toContain('A retry storm drained the checkout-api pool to zero');
  });

  it('counts what it rests on and how it was used', () => {
    expect(html).toContain('Rests on 3 incidents, used 3 times, helped 2, wrong 0.');
  });

  it('lists what it is connected to, with the relation in words and the reason', () => {
    expect(html).toContain('Connected to');
    expect(text(html)).toContain(`confirms ${DEPENDS.title}`);
    expect(text(html)).toContain(`refined by ${CANARY.title}`);
    expect(html).toContain('Both rest on the same crash in ACME-41.');
  });

  it('shows how it changed, newest first, with the previous text of a revision', () => {
    expect(html).toContain('How it changed');
    const withdrawn = html.indexOf('Evidence withdrawn');
    const refined = html.indexOf('>Refined<');
    const again = html.indexOf('Supported again');
    const learnedAt = html.indexOf('>Learned<');
    expect(withdrawn).toBeGreaterThan(-1);
    expect(withdrawn).toBeLessThan(refined);
    expect(refined).toBeLessThan(again);
    expect(again).toBeLessThan(learnedAt);
    expect(html).toContain('Before this change it read');
    expect(html).toContain('checkout-api restarts in a loop.');
    expect(html).toContain('by incident memory');
    // One row's actor is "Learning pass": it reads the same, never under that name.
    expect((html.match(/by incident memory/g) ?? []).length).toBe(4);
    expect(html).not.toContain('Learning pass');
    // A machine event name never reaches the page.
    expect(html).not.toContain('memory.entry.');
  });

  it('shows where it was used and whether it helped', () => {
    expect(html).toContain('Used in');
    expect(html).toContain('ACME-44');
    expect((html.match(/>helped</g) ?? []).length).toBe(2);
    expect(html).toContain('no outcome recorded yet');
    expect(html).toContain('offered when the room opened');
    expect(html).toContain('found by a search during the investigation');
  });

  it('keeps the sections in reading order', () => {
    const order = ['Why incident memory believes this', 'Connected to', 'How it changed', 'Used in'].map((h) => html.indexOf(`>${h}</h3>`));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('a member who cannot administer sees no admin action', () => {
    expect(html).not.toContain('>Correct<');
    expect(html).not.toContain('>Retire<');
    expect(html).not.toContain('>Delete<');
  });

  it('carries no em dash and no arrow', () => {
    expect(html).not.toMatch(/[\u2013\u2014\u2190\u2192]/);
  });
});

describe('<BeliefWhyView> states', () => {
  it('a contested, growing lesson says so', () => {
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={CANARY} canAdminister={false} isLoading />);
    expect(html).toContain('>Growing<');
    expect(html).toContain('>Response<');
    expect(html).toContain('>contested<');
  });

  it('while the detail loads, the claim is already there and the rest is a skeleton', () => {
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} canAdminister={false} isLoading />);
    expect(html).toContain(POOL.title);
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('Connected to');
  });

  it('a failed load says so in words and keeps the claim', () => {
    // An unknown code is logged for a developer and never printed.
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} canAdminister={false} error={new Error('internal_error')} />);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    expect(html).toContain(POOL.title);
    expect(html).toContain('Could not load why incident memory believes this.');
    expect(html).not.toContain('internal_error');
  });

  it('a hand-added thought with no evidence says plainly where it came from', () => {
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={NAT} detail={NAT_DETAIL} canAdminister={false} />);
    expect(html).toContain(LEGACY_NOTE);
    expect(html).toContain('Added by Dana Ops.');
    expect(html).not.toContain('<blockquote>');
    expect(html).toContain('Rests on 0 incidents, used 0 times, helped 0, wrong 0.');
    expect(html).toContain('Not connected to another thought yet.');
    expect(html).toContain('Not offered to a later investigation yet.');
    expect(html).toContain('corrected by a person');
  });

  it('a legacy thought from an incident, with no evidence, links to that incident', () => {
    const legacy = { ...POOL, kind: undefined, maturity: undefined, evidenceCount: undefined, sourceIncidents: [INC_41] };
    const html = renderToStaticMarkup(
      <BeliefWhyView slug="acme" entry={legacy} detail={{ entry: legacy, reasoning: null, evidence: [], history: [], links: [], citations: [] }} canAdminister={false} />,
    );
    expect(html).toContain(LEGACY_NOTE);
    expect(html).toContain('It came from');
    expect(html).toContain('>ACME-41</a>');
    expect(html).toContain('No history on record.');
  });

  it('a retired thought that was replaced points at what replaced it', () => {
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={OLD_CANARY} canAdminister onOpenThought={() => undefined} isLoading />);
    expect(html).toContain('>Retired<');
    expect(html).toContain('Another thought replaced this one.');
    expect(html).toContain('Open the thought that replaced it');
    // Already retired: correct and delete stay, retire is gone.
    expect(html).toContain('>Correct<');
    expect(html).not.toContain('>Retire<');
  });

  it('hideClaim leaves the title out (the list row above already shows it)', () => {
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} detail={POOL_DETAIL} canAdminister={false} hideClaim />);
    expect(html).not.toContain('sb-why-title');
    expect(html).toContain('Why incident memory believes this');
  });
});

describe('<BeliefWhyView> admin actions', () => {
  it('an administrator gets Correct, Retire and Delete, after the content', () => {
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} detail={POOL_DETAIL} canAdminister />);
    expect(html).toContain('>Correct<');
    expect(html).toContain('>Retire<');
    expect(html).toContain('>Delete<');
    expect(html.indexOf('>Used in</h3>')).toBeLessThan(html.indexOf('>Correct<'));
  });

  it('retire is an inline form that needs a reason', () => {
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} detail={POOL_DETAIL} canAdminister initialMode="retire" />);
    expect(html).toContain('Why are you retiring this thought?');
    expect(html).toContain(`maxLength="${RETIRE_REASON_MAX}"`);
    expect(html).toContain('stays readable here, with your reason in its history');
    // No reason yet: the button is there and disabled.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Retire thought<\/button>/);
    expect(html).toContain('>Cancel<');
  });

  it('correct is the inline edit, with the current words filled in', () => {
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} detail={POOL_DETAIL} canAdminister initialMode="correct" />);
    expect(html).toContain(`value="${POOL.title}"`);
    expect(html).toContain('>Save<');
    expect(html).toContain('learning never rewrites its text');
  });

  it('delete asks once more before it happens', () => {
    const html = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} detail={POOL_DETAIL} canAdminister initialMode="delete" />);
    expect(html).toContain('Confirm delete');
    expect(html).toContain('Delete this thought for good?');
  });
});

describe('<BeliefWhyView> and the wiki (feature 20261002-second-brain-vault)', () => {
  it('offers "Open wiki page" when it is given the page\'s address, and nothing otherwise', () => {
    const withLink = renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} detail={POOL_DETAIL} canAdminister={false} wikiHref="/?org=1&slug=acme&tab=grandbo&view=wiki&entry=x" />);
    expect(withLink).toContain('<a class="sb-link sb-why-wiki" href="/?org=1&amp;slug=acme&amp;tab=grandbo&amp;view=wiki&amp;entry=x">Open wiki page</a>');
    // It sits with the pills, before the reasoning.
    expect(withLink.indexOf('Open wiki page')).toBeLessThan(withLink.indexOf('Why incident memory believes this'));
    expect(renderToStaticMarkup(<BeliefWhyView slug="acme" entry={POOL} detail={POOL_DETAIL} canAdminister={false} />)).not.toContain('Open wiki page');
  });
});

describe('<BeliefWhyPanel>', () => {
  it('draws the detail the query holds', () => {
    const client = new QueryClient();
    client.setQueryData(['grandbo-entry', 'acme', POOL.id], POOL_DETAIL);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <BeliefWhyPanel slug="acme" entry={POOL} canAdminister={false} />
      </QueryClientProvider>,
    );
    expect(html).toContain(POOL_DETAIL.reasoning as string);
  });
});
