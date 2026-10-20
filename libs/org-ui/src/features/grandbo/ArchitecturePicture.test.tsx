// ArchitecturePicture.test.tsx: the architecture incident memory has pieced together,
// and why (feature 20261002-second-brain-learning-cycle, User Story 4).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArchitecturePicture, ArchitecturePictureGraph, edgeSentence, nodeSentence } from './ArchitecturePicture';
import { ASSUMED_NOTE, ArchitectureWhyView, EvidenceQuote, KNOWN_NOTE, QUOTE_CLAMP_CHARS, architectureHistoryLabel, groupEvidence, originLabel } from './ArchitectureWhyPanel';
import { EDGE_CHECKOUT_DB, INC_41, PICTURE, WHY_EDGE, WHY_ELEMENT } from './learning.fixtures';

function render(el: ReactElement, seed?: (client: QueryClient) => void): string {
  const client = new QueryClient();
  seed?.(client);
  return renderToStaticMarkup(<QueryClientProvider client={client}>{el}</QueryClientProvider>);
}

describe('<ArchitecturePictureGraph>', () => {
  const html = render(<ArchitecturePictureGraph slug="acme" picture={PICTURE} />);

  it('draws every resource and every dependency', () => {
    expect((html.match(/data-node="/g) ?? []).length).toBe(9);
    expect((html.match(/data-edge="/g) ?? []).length).toBe(7);
    expect(html).toContain('aria-label="Architecture picture: 9 resources and 7 dependencies."');
  });

  it('draws what was only assumed from incidents dashed, and what is known solid', () => {
    // canary-gate, session-cache, card-acquirer are assumed; six are known.
    expect((html.match(/class="sb-arch-node-box sb-arch-node-box--assumed"/g) ?? []).length).toBe(3 + 1); // + the legend's sample
    expect((html.match(/sb-arch-edge sb-arch-edge--assumed/g) ?? []).length).toBe(4);
    expect(html).toMatch(/sb-arch-node sb-arch-node--component sb-arch-node--assumed"[^>]*data-node="el-canary"/);
    expect(html).toMatch(/sb-arch-node sb-arch-node--data_store"[^>]*data-node="el-db"/);
  });

  it('has a legend that says what dashed and solid mean and names the four types', () => {
    expect(html).toContain('Solid: known from a cloud account or a document');
    expect(html).toContain('Dashed: assumed from incidents only');
    for (const label of ['Service', 'Component', 'Data store', 'External dependency']) expect(html).toContain(label);
    expect(html).toContain('An arrow points from a resource to what it depends on.');
    expect(html).toContain('The number on a resource is how many incidents support it.');
  });

  it('every dependency reads "depends on" and carries an arrowhead', () => {
    expect(html).toContain('aria-label="checkout-api depends on payments-db. Assumed from incidents. 2 incidents support it."');
    expect((html.match(/marker-end="url\(#sb-arrow-[^)]+\)"/g) ?? []).length).toBe(7);
  });

  it('a resource is labelled by its title, says its type, and shows how many incidents support it', () => {
    expect(html).toContain('aria-label="checkout-api, service. Known. 3 incidents support it."');
    expect(html).toContain('aria-label="canary-gate, component. Assumed from incidents. 1 incident supports it."');
    expect(html).toMatch(/<text class="sb-arch-node-text"[^>]*>checkout-api<\/text><text class="sb-arch-node-count"[^>]*>3<\/text>/);
    // No incident: no count.
    expect(html).toMatch(/<text class="sb-arch-node-text"[^>]*>web-frontend<\/text><\/g>/);
  });

  it('draws a name in full when it fits, and keeps the whole name in the tooltip', () => {
    expect(html).toMatch(/<title>Orders Archive Database, data store\. Known\.<\/title>/);
    expect(html).toMatch(/<text class="sb-arch-node-text"[^>]*>Orders Archive Database<\/text>/);
    const long = { ...PICTURE.nodes[0], id: 'long', key: 'long', title: 'Checkout API Service for the European storefront' };
    const out = render(<ArchitecturePictureGraph slug="acme" picture={{ nodes: [long], edges: [] }} />);
    expect(out).toContain('<title>Checkout API Service for the European storefront, service. Known.</title>');
    expect(out).toMatch(/<text class="sb-arch-node-text"[^>]*>Checkout API Service for th…<\/text>/);
  });

  it('resources and dependencies are focusable buttons', () => {
    expect((html.match(/role="button" tabindex="0" aria-pressed="false"/g) ?? []).length).toBe(16);
  });

  it('offers filters: the four types, assumed only, and a text search', () => {
    expect(html).toContain('aria-label="Filter the picture"');
    expect(html).toContain('Assumed only');
    expect(html).toContain('aria-label="Find a resource in the picture"');
  });

  it('with nothing selected the panel says how to ask why', () => {
    expect(html).toContain('aria-label="How to use the picture"');
    expect(html).toContain('Select a resource or a dependency to see why incident memory believes it');
  });

  it('marks unconnected resources as such', () => {
    expect(html).toContain('No dependency known yet');
  });

  it('carries no em dash and no arrow character', () => {
    expect(html).not.toMatch(/[\u2013\u2014\u2190\u2192]/);
  });
});

describe('<ArchitecturePictureGraph> selection and filters', () => {
  it('a selected dependency is marked, labelled "depends on", and opens its why beside the picture', () => {
    const html = render(<ArchitecturePictureGraph slug="acme" picture={PICTURE} initialSelection={{ kind: 'relationship', id: EDGE_CHECKOUT_DB }} />, (c) =>
      c.setQueryData(['architecture-why', 'acme', 'relationship', EDGE_CHECKOUT_DB], WHY_EDGE),
    );
    expect(html).toMatch(/sb-arch-edge--selected" role="button" tabindex="0" aria-pressed="true"/);
    expect(html).toContain('>depends on</text>');
    expect(html).toContain('aria-label="Why incident memory believes this"');
    expect(html).toContain('<h2 class="sb-why-title">checkout-api depends on payments-db</h2>');
    expect(html).toContain('Order writes go straight from checkout-api to payments-db.');
  });

  it('before the why arrives the panel already names what was selected', () => {
    const html = render(<ArchitecturePictureGraph slug="acme" picture={PICTURE} initialSelection={{ kind: 'element', id: 'el-canary' }} />);
    expect(html).toContain('<h2 class="sb-why-title">canary-gate</h2>');
    expect(html).toContain('Assumed from incidents');
    expect(html).toContain('>Component<');
  });

  it('a selected resource fades the rest of the picture and lists what it connects to', () => {
    const html = render(<ArchitecturePictureGraph slug="acme" picture={PICTURE} initialSelection={{ kind: 'element', id: 'el-db' }} />);
    // payments-db and its neighbours stay; everything else fades back.
    expect(html).not.toMatch(/sb-arch-dim[^"]*"[^>]*data-node="el-db"/);
    expect(html).toMatch(/sb-arch-dim"[^>]*data-node="/);
    expect(html).toContain('Used by</h3>');
    expect(html).toMatch(/class="sb-arch-conn-chip[^"]*"[^>]*>.*checkout-api<\/button>/);
    expect(html).toContain('aria-label="Close the details"');
  });

  it('with nothing selected nothing fades', () => {
    const html = render(<ArchitecturePictureGraph slug="acme" picture={PICTURE} />);
    expect(html).not.toContain('sb-arch-dim');
  });

  it('assumed only narrows the picture and says it is filtered', () => {
    const html = render(<ArchitecturePictureGraph slug="acme" picture={PICTURE} initialFilters={{ assumedOnly: true }} />);
    expect((html.match(/data-node="/g) ?? []).length).toBe(6);
    expect(html).toContain('6 resources and 4 dependencies, filtered.');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Assumed only/);
  });

  it('a search that matches nothing says so and offers to clear', () => {
    const html = render(<ArchitecturePictureGraph slug="acme" picture={PICTURE} initialFilters={{ query: 'zzz' }} />);
    expect(html).toContain('Nothing in the picture matches these filters.');
    expect(html).toContain('Clear filters');
    expect(html).not.toContain('data-node="');
  });

  it('a big picture starts readable: the best-evidenced resources, the count, and a way to see all', () => {
    const nodes = Array.from({ length: 70 }, (_, i) => ({ ...PICTURE.nodes[0], id: `n${i}`, key: `n${i}`, title: `service-${i}`, incidentCount: i % 5 }));
    const html = render(<ArchitecturePictureGraph slug="acme" picture={{ nodes, edges: [] }} />);
    expect((html.match(/data-node="/g) ?? []).length).toBe(40);
    expect(html).toContain('Showing 40 of 70 resources: the ones with the most evidence, and what they connect to.');
    expect(html).toContain('Show all 70');
  });
});

describe('<ArchitecturePictureGraph> empty', () => {
  it('explains how the picture fills in', () => {
    const html = render(<ArchitecturePictureGraph slug="acme" picture={{ nodes: [], edges: [] }} />);
    expect(html).toContain('No picture of the architecture yet');
    expect(html).toContain('as incidents are resolved');
    expect(html).toContain('as cloud accounts and documents are connected');
    expect(html).toContain('Connect a cloud account');
    expect(html).toContain('add an architecture document');
    expect(html).not.toContain('<svg class="sb-arch"');
  });
});

describe('<ArchitecturePicture> (loading and failure)', () => {
  it('is a skeleton until the picture arrives', () => {
    const html = render(<ArchitecturePicture slug="acme" />);
    expect(html).toContain('aria-hidden="true"');
  });

  it('draws the picture the query holds', () => {
    const html = render(<ArchitecturePicture slug="acme" />, (c) => c.setQueryData(['architecture-picture', 'acme'], PICTURE));
    expect((html.match(/data-node="/g) ?? []).length).toBe(9);
  });
});

describe('<ArchitectureWhyView>', () => {
  it('an assumed dependency: what it is, that it was assumed, each quote with its incident and the reasoning, and its history', () => {
    const html = renderToStaticMarkup(<ArchitectureWhyView slug="acme" selection={{ kind: 'relationship', id: EDGE_CHECKOUT_DB }} why={WHY_EDGE} />);
    expect(html).toContain('checkout-api depends on payments-db');
    expect(html).toContain('>Dependency<');
    expect(html).toContain('Assumed from incidents');
    expect(html).toContain(ASSUMED_NOTE);
    // Three quotes from two incidents. The server repeats the reasoning on every
    // row; it is printed once per incident, with that incident's quotes under it.
    expect((html.match(/<blockquote>/g) ?? []).length).toBe(3);
    expect((html.match(/data-testid="evidence-group"/g) ?? []).length).toBe(2);
    expect((html.match(/Order writes go straight from checkout-api to payments-db\./g) ?? []).length).toBe(1);
    expect(html).toMatch(/Order writes go straight[^<]*<\/p><figure class="sb-quote"><blockquote>[^<]*time out against payments-db[^<]*<\/blockquote><blockquote>[^<]*no connections from checkout-api[^<]*<\/blockquote><figcaption/);
    // Newest incident first.
    expect(html.indexOf('Order writes go straight')).toBeLessThan(html.indexOf('checkout-api holds a connection pool'));
    expect(html).toContain('checkout-api holds a connection pool to payments-db and cannot become ready without it.');
    expect(html).toContain(`incident=${INC_41.incidentId}`);
    expect(html).toContain('ACME-41: Checkout 5xx after a config change');
    expect(html).toContain('How it changed');
    expect(html).toContain('ACME-47 added as evidence.');
    // Newest first.
    expect(html.indexOf('ACME-47 added as evidence.')).toBeLessThan(html.indexOf('Assumed from ACME-41.'));
    // No sources: nothing but incidents says so.
    expect(html).not.toContain('Known from</h3>');
    expect(html).not.toContain('architecture.relationship');
  });

  it('a known resource: its sources, then the incidents that showed it', () => {
    const html = renderToStaticMarkup(<ArchitectureWhyView slug="acme" selection={{ kind: 'element', id: 'el-db' }} why={WHY_ELEMENT} />);
    expect(html).toContain('<h2 class="sb-why-title">payments-db</h2>');
    expect(html).toContain('The Postgres cluster behind payments and order writes.');
    expect(html).toContain('>Data store<');
    expect(html).toContain('>Known<');
    expect(html).toContain(KNOWN_NOTE);
    expect(html).toContain('Known from</h3>');
    expect(html).toContain('AWS account acme-prod');
    expect(html).toContain('Cloud account (AWS)');
    expect(html.indexOf('Known from</h3>')).toBeLessThan(html.indexOf('Why incident memory believes this</h3>'));
  });

  it('a known resource no incident has shown says so', () => {
    const html = renderToStaticMarkup(
      <ArchitectureWhyView slug="acme" selection={{ kind: 'element', id: 'el-web' }} why={{ ...WHY_ELEMENT, evidence: [], history: [] }} />,
    );
    expect(html).toContain('No incident has shown this yet. It is known from its sources.');
    expect(html).toContain('No history on record.');
  });

  it('loading and failure', () => {
    const loading = renderToStaticMarkup(<ArchitectureWhyView slug="acme" selection={{ kind: 'element', id: 'x' }} preview={{ title: 'payments-db', type: 'data_store', assumed: false }} isLoading />);
    expect(loading).toContain('payments-db');
    expect(loading).toContain('aria-hidden="true"');
    const failed = renderToStaticMarkup(<ArchitectureWhyView slug="acme" selection={{ kind: 'element', id: 'x' }} error={new Error('not_found')} />);
    expect(failed).toContain('That could not be found.');
  });

  it('points at the architecture map for corrections', () => {
    const html = renderToStaticMarkup(<ArchitectureWhyView slug="acme" selection={{ kind: 'element', id: 'el-db' }} why={WHY_ELEMENT} />);
    expect(html).toContain('href="/?org=1&amp;slug=acme&amp;tab=architecture"');
  });
});

describe('words', () => {
  it('sentences for a resource and a dependency', () => {
    expect(nodeSentence(PICTURE.nodes[0])).toBe('web-frontend, service. Known.');
    const titles = new Map(PICTURE.nodes.map((n) => [n.id, n.title]));
    expect(edgeSentence(PICTURE.edges[0], titles)).toBe('web-frontend depends on checkout-api. Known.');
  });
  it('groups evidence rows by incident and reasoning, newest incident first, quotes in timeline order', () => {
    const groups = groupEvidence(WHY_EDGE.evidence);
    expect(groups.map((g) => [g.incidentDisplayId, g.quotes.map((q) => q.seq)])).toEqual([
      ['ACME-47', [15, 17]],
      ['ACME-41', [18]],
    ]);
    expect(groups[0].at).toBe('2026-09-28T15:54:00.000Z');
    // The same incident with a different reasoning is its own group; a repeated row is one quote.
    const row = WHY_EDGE.evidence[0];
    expect(groupEvidence([row, row, { ...row, seq: 30, reasoning: 'Another reading.' }])).toHaveLength(2);
    expect(groupEvidence([row, row])[0].quotes).toHaveLength(1);
    expect(groupEvidence([])).toEqual([]);
  });

  it('origins and history kinds read as words', () => {
    expect(originLabel('aws')).toBe('Cloud account (AWS)');
    expect(originLabel('some_new-origin')).toBe('Some new origin');
    expect(architectureHistoryLabel('architecture.element.evidence_added')).toBe('Evidence added');
    expect(architectureHistoryLabel('')).toBe('Changed');
  });
});

describe('<EvidenceQuote>', () => {
  it('shows a short finding whole, with no button', () => {
    const html = renderToStaticMarkup(<EvidenceQuote quote="Pool size was zero." />);
    expect(html).toBe('<blockquote>“Pool size was zero.”</blockquote>');
  });

  it('clamps a long finding to its first lines, keeps every word in the page, and offers the rest', () => {
    const quote = 'checkout-api pods not ready, 22 restarts each. '.repeat(Math.ceil(QUOTE_CLAMP_CHARS / 40));
    const html = renderToStaticMarkup(<EvidenceQuote quote={quote} />);
    expect(html).toContain('<blockquote class="sb-quote-clamped">');
    expect(html).toContain(quote.trim());
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Show the whole finding');
  });
});
