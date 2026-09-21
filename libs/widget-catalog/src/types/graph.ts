// The topology widget type (feature 20260921-140000). What connects to what: the
// dependency chain of a failing service, blast radius, lateral movement.
//
// `op: null` and `built: 'platform'`: no telemetry source returns a graph. Landfall
// builds this one from its OWN architecture map, centred on an entity the request names
// as its subject rather than on a signed query. Research R5a records why `codeFinding`
// was not a usable precedent for that (nothing ever asks for a codeFinding) and what the
// request branch had to add.
//
// Every node and edge carries a `trust`, and this is not decoration. The architecture
// map is extracted by a model from uploaded documents and its read filters only on
// `status: 'active'`, so without it a dependency inferred from a PDF would be drawn on a
// war-room canvas identically to one a person confirmed.
import { defineWidgetType } from '../plugin';

export const graphWidgetType = defineWidgetType({
  op: null,
  entry: {
    type: 'graph',
    label: 'Topology',
    purpose:
      'What a resource connects to, drawn as a graph: what it depends on, what depends on it, and how sure Landfall is about each link. Use it to show blast radius or a dependency chain, rather than describing one in prose.',
    bestFor: [
      'what depends on the failing service',
      'blast radius of one resource',
      'the dependency chain between an alert and its cause',
      'which services share a data store',
      'what a compromised host can reach',
    ],
    dataShape:
      '{ nodes: [{ id, label, kind?, tone?, entity?: { kind, id, label? }, trust?: "confirmed"|"established"|"inferred", detail? }], edges: [{ from, to, label?, kind?, tone?, trust?, direction?: "forward"|"both"|"none" }], focus?, omitted?, legend? } — every edge endpoint must name a node that exists; a node with an entity links to that resource page and joins the canvas cross-highlight; trust says whether a person confirmed the link or a model inferred it; the layout is chosen by the renderer, never by the payload',
    example: {
      focus: 'checkout',
      legend: 'Dashed links were inferred from architecture documents and not confirmed.',
      nodes: [
        { id: 'checkout', label: 'checkout', entity: { kind: 'service', id: 'checkout' }, tone: 'critical', trust: 'confirmed' },
        { id: 'orders-db', label: 'orders', entity: { kind: 'database', id: 'orders' }, tone: 'warning', trust: 'confirmed' },
        { id: 'cart', label: 'cart', entity: { kind: 'service', id: 'cart' }, tone: 'good', trust: 'established' },
        { id: 'pricing', label: 'pricing', entity: { kind: 'service', id: 'pricing' }, tone: 'neutral', trust: 'inferred' },
      ],
      edges: [
        { from: 'checkout', to: 'orders-db', kind: 'depends_on', trust: 'confirmed', tone: 'critical' },
        { from: 'cart', to: 'orders-db', kind: 'depends_on', trust: 'confirmed' },
        { from: 'checkout', to: 'pricing', kind: 'depends_on', trust: 'inferred' },
      ],
      omitted: 0,
    },
    options: { window: false, queryBacked: false, dataOnly: true, built: 'platform' },
    layout: { wide: true, defaultHeight: 320 },
  },
});
