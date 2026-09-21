// String-rendered (this lib's Jest runs in node with no jsdom), which is itself part of
// what these assert: neither body may need layout or measurement to produce correct
// markup. The graph body in particular lays out through a pure function of an explicit
// width, so it draws a real picture here rather than an empty frame.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EventsBody, GraphBody, actorsAppearingOnce, groupByActor } from './bodies';
import type { AuditEvent, EventsData, GraphData } from './types';

const ev = (actorId: string, action: string, extra: Partial<AuditEvent> = {}): AuditEvent => ({
  t: '2026-09-21T03:12:44Z',
  actor: { kind: 'role', id: actorId },
  action,
  ...extra,
});

const render = (el: React.ReactElement): string => renderToStaticMarkup(el);

describe('actorsAppearingOnce', () => {
  it('derives the marker instead of trusting a producer-supplied list', () => {
    // The data model deliberately has no `firstSeenActors` field: a producer must not
    // assert novelty the renderer cannot verify from the payload in front of it.
    const once = actorsAppearingOnce([ev('a', 'x'), ev('a', 'y'), ev('b', 'z')]);
    expect([...once]).toEqual(['b']);
  });
});

describe('groupByActor', () => {
  it('orders by activity then by actor id, so the grouping is stable', () => {
    const groups = groupByActor([ev('b', '1'), ev('a', '2'), ev('a', '3'), ev('c', '4')]);
    expect(groups.map((g) => [g.actor.id, g.events.length])).toEqual([
      ['a', 2],
      ['b', 1],
      ['c', 1],
    ]);
  });
});

describe('EventsBody', () => {
  const data: EventsData = {
    events: [
      ev('deploy-ci', 'UpdateDistribution', { target: { kind: 'cloudfront_distribution', id: 'E123ABC' }, outcome: 'success', sourceIp: '203.0.113.42' }),
      ev('deploy-ci', 'CreateInvalidation', { outcome: 'success' }),
      ev('intern', 'PutBucketPolicy', { target: { kind: 'bucket', id: 'assets' }, outcome: 'denied', errorCode: 'AccessDenied' }),
    ],
  };

  it('shows actor, action, target and outcome on every row', () => {
    const html = render(<EventsBody data={data as unknown as Record<string, unknown>} slug="acme" />);
    expect(html).toContain('deploy-ci');
    expect(html).toContain('UpdateDistribution');
    expect(html).toContain('E123ABC');
    expect(html).toContain('denied');
    expect(html).toContain('AccessDenied');
    expect(html).toContain('203.0.113.42');
  });

  it('marks an actor that appears once, worded as what it can actually see', () => {
    const html = render(<EventsBody data={data as unknown as Record<string, unknown>} />);
    expect(html).toContain('only appearance in this window');
    // The marker is about THIS payload, never a claim about the actor's history.
    expect(html).not.toContain('first seen');
  });

  it('says an event has no target rather than inventing one', () => {
    const html = render(<EventsBody data={{ events: [ev('x', 'Something')] } as unknown as Record<string, unknown>} />);
    expect(html).toContain('no target recorded');
  });

  it('distinguishes a successful read with nothing in it from a failure', () => {
    const html = render(<EventsBody data={{ events: [] } as unknown as Record<string, unknown>} />);
    expect(html).toContain('no events in this window');
    expect(html).not.toContain('No data');
  });

  it('renders every value as text, never as markup', () => {
    const nasty = ev('<img src=x onerror=alert(1)>', '<script>alert(1)</script>');
    const html = render(<EventsBody data={{ events: [nasty] } as unknown as Record<string, unknown>} />);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('GraphBody', () => {
  const data: GraphData = {
    focus: 'checkout',
    nodes: [
      { id: 'checkout', label: 'checkout', entity: { kind: 'service', id: 'checkout' }, tone: 'critical', trust: 'confirmed' },
      { id: 'orders', label: 'orders', entity: { kind: 'database', id: 'orders' }, trust: 'confirmed' },
      { id: 'pricing', label: 'pricing', entity: { kind: 'service', id: 'pricing' }, trust: 'inferred' },
    ],
    edges: [
      { from: 'checkout', to: 'orders', kind: 'depends_on', trust: 'confirmed' },
      { from: 'checkout', to: 'pricing', kind: 'depends_on', trust: 'inferred' },
    ],
  };

  it('draws a real picture without any measurement, at the fallback width', () => {
    const html = render(<GraphBody data={data as unknown as Record<string, unknown>} slug="acme" />);
    expect(html).toContain('<svg');
    expect((html.match(/<circle/g) ?? [])).toHaveLength(3);
    expect((html.match(/<line/g) ?? [])).toHaveLength(2);
  });

  it('distinguishes an inferred link from a confirmed one, and SAYS what that means', () => {
    // The architecture map is model-extracted from uploaded documents. A responder
    // reading this during an incident has to be able to tell a guess from a fact.
    const html = render(<GraphBody data={data as unknown as Record<string, unknown>} />);
    expect(html).toContain('data-trust="inferred"');
    expect(html).toContain('stroke-dasharray');
    expect(html).toContain('inferred from architecture documents');
  });

  it('states how many nodes it is not showing', () => {
    const many: GraphData = { nodes: Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, label: `n${i}` })), edges: [], omitted: 5 };
    const html = render(<GraphBody data={many as unknown as Record<string, unknown>} />);
    expect(html).toMatch(/\d+ more not shown/);
  });

  it('renders the nodes when there are no edges at all', () => {
    const html = render(<GraphBody data={{ nodes: [{ id: 'a', label: 'alone' }], edges: [] } as unknown as Record<string, unknown>} />);
    expect(html).toContain('alone');
    expect(html).toContain('<circle');
  });

  it('says so when there is nothing connected', () => {
    const html = render(<GraphBody data={{ nodes: [], edges: [] } as unknown as Record<string, unknown>} />);
    expect(html).toContain('nothing connected to show');
  });

  it('renders labels as text', () => {
    const html = render(<GraphBody data={{ nodes: [{ id: 'a', label: '<script>alert(1)</script>' }], edges: [] } as unknown as Record<string, unknown>} />);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
