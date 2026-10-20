// mindmap.test.ts: incident memory's map is drawn entirely from what these two
// functions return, so the tree and the layout are pinned here.
import type { GrandboEntry } from '../../api';
import { LAYOUT, ROOT_ID, buildMindMap, findNode, incidentLabel, incidentNames, isMachineSubjectKey, layoutMindMap, linkPath, listGroupLabel, pageCount, pathTo, relatedThoughts, shorten, subjectLabel, thoughtId } from './mindmap';

let n = 0;
function entry(over: Partial<GrandboEntry>): GrandboEntry {
  n += 1;
  return {
    id: `e${n}`,
    subjectType: 'service',
    subjectKey: 'checkout',
    tags: [],
    title: `Thought ${n}`,
    summary: 'A summary.',
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIncidents: [],
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: `2026-09-${String(10 + (n % 18)).padStart(2, '0')}T00:00:00.000Z`,
    ...over,
  };
}

const INCIDENT_A = { incidentId: 'a1', incidentDisplayId: 'Landfall 166' };
const INCIDENT_B = { incidentId: 'b2', incidentDisplayId: 'Landfall 168' };

describe('buildMindMap', () => {
  const entries = [
    entry({ id: 'pool', title: 'Pool size zero crash-loops checkout', sourceIncidents: [INCIDENT_A], tags: ['checkout', 'pool', 'config'] }),
    entry({ id: 'canary', title: 'The canary gate only checks Global 5xx', sourceIncidents: [INCIDENT_A], tags: ['deploy', 'canary'] }),
    entry({ id: 'nat', subjectType: 'dependency', subjectKey: 'nat-gateway', title: 'One NAT gateway served every zone', sourceIncidents: [INCIDENT_B], tags: ['network', 'nat'] }),
    entry({ id: 'acq', subjectType: 'vendor', subjectKey: 'card-acquirer', title: 'Acquirer allowlists our NAT addresses', tags: ['network', 'nat', 'payments'] }),
    entry({ id: 'misc', subjectType: 'other', subjectKey: 'incident-01a0ec8c-72c8-73c3-99f5-f74fefc9bcf6', title: 'Edge warning named the wrong layer', sourceIncidents: [INCIDENT_A] }),
  ];
  const root = buildMindMap(entries, 'Incident memory');

  it('groups thoughts by kind of subject, then subject, in a fixed order', () => {
    expect(root.id).toBe(ROOT_ID);
    expect(root.count).toBe(5);
    expect(root.children.map((c) => c.label)).toEqual(['Services', 'Dependencies', 'Vendors', 'From incidents']);
    const services = root.children[0];
    expect(services.count).toBe(2);
    expect(services.children).toHaveLength(1);
    expect(services.children[0].label).toBe('checkout');
    expect(services.children[0].children.map((t) => t.entry?.id).sort()).toEqual(['canary', 'pool']);
  });

  it('names a subject filed under its incident by the incident display id, not the machine key', () => {
    expect(subjectLabel(entries[4])).toBe('Landfall 166');
    expect(incidentLabel('Landfall 166')).toBe('Landfall 166');
    // An old incident has no display id and carries its raw id: say so in words.
    expect(incidentLabel('01a06c20-7487-79b1-8ce8-f51987570dbc')).toBe('Incident 01a06c20');
  });

  it('hangs thoughts filed under nothing in particular straight off their category', () => {
    const fromIncidents = root.children[3];
    expect(fromIncidents.label).toBe('From incidents');
    expect(fromIncidents.children.map((c) => c.kind)).toEqual(['thought']);
    expect(fromIncidents.children[0].entry?.id).toBe('misc');
    expect(pathTo(root, thoughtId('misc')).map((x) => x.label)).toEqual(['Incident memory', 'From incidents', 'Edge warning named the wrong layer']);
  });

  it('gives each thought its connections: the incidents it came from and the thoughts related to it', () => {
    const pool = findNode(root, thoughtId('pool'))!;
    const kinds = pool.children.map((c) => `${c.kind}:${c.label}`);
    expect(kinds).toContain('incident:Landfall 166');
    // Same incident and same subject: the canary thought. Same incident: the edge warning.
    expect(pool.children.filter((c) => c.kind === 'thought').map((c) => c.entry?.id)).toEqual(['canary', 'misc']);
    // A related thought points at the real thought, so focusing it re-centres there.
    expect(pool.children.find((c) => c.entry?.id === 'canary')?.targetId).toBe(thoughtId('canary'));
  });

  it('relates thoughts through shared tags too, strongest first', () => {
    const nat = entries.find((e) => e.id === 'nat')!;
    expect(relatedThoughts(nat, entries).map((e) => e.id)).toEqual(['acq']);
    expect(relatedThoughts(entries[0], entries, 1).map((e) => e.id)).toEqual(['canary']);
  });

  it('finds a node and the breadcrumb to it, never routing through a related link', () => {
    const trail = pathTo(root, thoughtId('canary')).map((x) => x.label);
    expect(trail).toEqual(['Incident memory', 'Services', 'checkout', 'The canary gate only checks Global 5xx']);
    expect(pathTo(root, 'nope')).toEqual([]);
    expect(findNode(root, 'nope')).toBeUndefined();
  });

  it('is an empty root when nothing is known yet', () => {
    const empty = buildMindMap([], 'Incident memory');
    expect(empty.children).toEqual([]);
    expect(layoutMindMap(empty).nodes).toHaveLength(1);
  });
});

describe('layoutMindMap', () => {
  const entries = [
    ...Array.from({ length: 7 }, (_, i) => entry({ subjectKey: 'checkout', title: `Checkout thought ${i}` })),
    entry({ subjectKey: 'payments', title: 'Payments thought' }),
    entry({ subjectType: 'vendor', subjectKey: 'acquirer', title: 'Vendor thought' }),
    entry({ subjectType: 'runbook', subjectKey: 'web-edge', title: 'Runbook thought' }),
  ];
  const root = buildMindMap(entries, 'Incident memory');

  it('puts the focus at the centre, its children on the first ring and theirs on the second', () => {
    const layout = layoutMindMap(root);
    const centre = layout.nodes.find((p) => p.ring === 0)!;
    expect([centre.x, centre.y]).toEqual([0, 0]);
    const ring1 = layout.nodes.filter((p) => p.ring === 1);
    expect(ring1.map((p) => p.node.label)).toEqual(['Services', 'Vendors', 'Runbooks']);
    for (const p of ring1) {
      // On the first ellipse.
      expect((p.x / LAYOUT.ring1.rx) ** 2 + (p.y / LAYOUT.ring1.ry) ** 2).toBeCloseTo(1, 5);
    }
    const ring2 = layout.nodes.filter((p) => p.ring === 2);
    expect(ring2.map((p) => p.node.label).sort()).toEqual(['acquirer', 'checkout', 'payments', 'web-edge']);
    expect(layout.links).toHaveLength(ring1.length + ring2.length);
    expect(layout.nodes.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && p.width >= 64)).toBe(true);
  });

  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean =>
    Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;

  it('keeps every node inside the view, and the view the same size at every depth', () => {
    for (const focus of [root, root.children[0], root.children[0].children[0], root.children[0].children[0].children[0]]) {
      const layout = layoutMindMap(focus);
      expect([layout.halfWidth, layout.halfHeight]).toEqual([LAYOUT.halfWidth, LAYOUT.halfHeight]);
      for (const p of layout.nodes) {
        expect(Math.abs(p.x) + p.width / 2).toBeLessThanOrEqual(layout.halfWidth);
        expect(Math.abs(p.y) + p.height / 2).toBeLessThanOrEqual(layout.halfHeight);
      }
    }
  });

  it('never draws one label over another, at any depth of a realistic brain', () => {
    const titles = ['A pool size of zero crash-loops checkout at start', 'Checkout holds a database connection while it waits', 'The canary gate only checks Global 5xx', 'Deep health checks flap hosts that are only waiting'];
    const many = [
      ...titles.map((title, i) => entry({ subjectKey: 'checkout', title, tags: ['checkout', 'database'], sourceIncidents: [i % 2 ? INCIDENT_A : INCIDENT_B] })),
      ...['payments', 'inventory', 'orders-worker', 'web-edge', 'search'].map((key) => entry({ subjectKey: key, title: `What we learned about ${key} under load`, tags: ['checkout', 'database'], sourceIncidents: [INCIDENT_B] })),
      ...['nat-gateway', 'checkout-db', 'orders-queue'].map((key) => entry({ subjectType: 'dependency', subjectKey: key, title: `Dependency note for ${key}`, sourceIncidents: [INCIDENT_B] })),
      ...['5xx-all-regions', 'request-spike'].map((key) => entry({ subjectType: 'alert_pattern', subjectKey: key, title: `Alert pattern ${key}` })),
      ...['card-acquirer', 'aws'].map((key) => entry({ subjectType: 'vendor', subjectKey: key, title: `Vendor note ${key}` })),
      entry({ subjectType: 'runbook', subjectKey: 'web-edge', title: 'Prefer a config correction over a rollback' }),
      entry({ subjectType: 'other', subjectKey: 'incident-01a0ec8c-72c8-73c3-99f5-f74fefc9bcf6', title: 'The edge warning blamed the network', sourceIncidents: [INCIDENT_A] }),
    ];
    const brain = buildMindMap(many, 'Incident memory');
    const visit = (node: typeof brain, depth: number): void => {
      const layout = layoutMindMap(node);
      for (let i = 0; i < layout.nodes.length; i += 1) {
        for (let j = i + 1; j < layout.nodes.length; j += 1) {
          if (overlaps(layout.nodes[i], layout.nodes[j])) {
            throw new Error(`"${layout.nodes[i].text}" overlaps "${layout.nodes[j].text}" with "${node.label}" at the centre`);
          }
        }
      }
      if (depth < 3) for (const child of node.children) if (!child.targetId && child.kind !== 'incident') visit(child, depth + 1);
    };
    visit(brain, 0);
  });

  it('caps a branch on the second ring and says how many more there are', () => {
    const services = root.children[0];
    const layout = layoutMindMap(services);
    const underCheckout = layout.nodes.filter((p) => p.parentId === services.children[0].id);
    expect(underCheckout.length).toBeLessThanOrEqual(LAYOUT.maxGrandchildrenPerChild);
    const more = underCheckout.find((p) => p.node.kind === 'more')!;
    expect(more.node.label).toBe(`+${7 - (underCheckout.length - 1)} more`);
    expect(more.node.targetId).toBe(services.children[0].id);
  });

  it('pages a focus with more branches than fit, uses both rings for them, and wraps', () => {
    const many = buildMindMap(Array.from({ length: 30 }, (_, i) => entry({ subjectKey: `svc-${String(i).padStart(2, '0')}`, title: `T${i}` })), 'Incident memory');
    const services = many.children[0];
    expect(pageCount(services)).toBe(3);
    const first = layoutMindMap(services, 0).nodes.filter((p) => p.ring !== 0);
    expect(first).toHaveLength(LAYOUT.maxChildren);
    const more = first.find((p) => p.node.kind === 'more')!;
    expect(more.node.targetId).toBe(services.id);
    // No grandchildren are drawn, and the children alternate between the two rings.
    expect(first.every((p) => p.parentId === services.id)).toBe(true);
    expect(new Set(first.map((p) => p.ring))).toEqual(new Set([1, 2]));
    const second = layoutMindMap(services, 1).nodes.filter((p) => p.ring !== 0 && p.node.kind !== 'more');
    const firstLabels = new Set(first.map((p) => p.node.label));
    expect(second.every((p) => !firstLabels.has(p.node.label))).toBe(true);
    expect(layoutMindMap(services, 3).nodes.map((p) => p.node.id)).toEqual(layoutMindMap(services, 0).nodes.map((p) => p.node.id));
  });

  it('is deterministic', () => {
    expect(layoutMindMap(root)).toEqual(layoutMindMap(root));
  });

  it('keeps full-length labels inside the view and clear of each other, from a few branches to many', () => {
    for (const count of [3, 5, 8, 12, 20]) {
      const longTitles = Array.from({ length: count }, (_, i) => entry({ subjectKey: 'checkout', title: `A rather long thought title number ${i} about checkout`, sourceIncidents: i % 2 ? [INCIDENT_A] : [] }));
      const longSubjects = Array.from({ length: count }, (_, i) => entry({ subjectKey: `service-with-a-long-name-${i}-here`, title: `T${i}` }));
      const focuses = [buildMindMap(longTitles, 'Incident memory').children[0].children[0], buildMindMap(longSubjects, 'Incident memory').children[0]];
      for (const focus of focuses) {
        const layout = layoutMindMap(focus);
        for (let i = 0; i < layout.nodes.length; i += 1) {
          const p = layout.nodes[i];
          expect(Math.abs(p.x) + p.width / 2).toBeLessThanOrEqual(layout.halfWidth);
          expect(Math.abs(p.y) + p.height / 2).toBeLessThanOrEqual(layout.halfHeight);
          for (let j = i + 1; j < layout.nodes.length; j += 1) expect(overlaps(p, layout.nodes[j])).toBe(false);
        }
      }
    }
  });

  it('gives branches with nothing of their own one roomier ring', () => {
    const thought = findNode(root, root.children[0].children[0].children[0].id)!;
    const subject = root.children[0].children[1]; // payments: one thought, which has no connections
    const layout = layoutMindMap(subject);
    const ring = layout.nodes.filter((p) => p.ring === 1);
    expect(ring).toHaveLength(subject.children.length);
    for (const p of ring) expect((p.x / LAYOUT.ringAlone.rx) ** 2 + (p.y / LAYOUT.ringAlone.ry) ** 2).toBeCloseTo(1, 5);
    expect(thought.kind).toBe('thought');
  });

  it('places two branches left and right, and one alone below nothing odd', () => {
    const two = buildMindMap([entry({ subjectType: 'service', title: 'A' }), entry({ subjectType: 'vendor', subjectKey: 'v', title: 'B' })], 'Incident memory');
    const ring1 = layoutMindMap(two).nodes.filter((p) => p.ring === 1);
    expect(ring1).toHaveLength(2);
    expect(Math.abs(ring1[0].y)).toBeLessThan(1);
    expect(Math.sign(ring1[0].x)).toBe(-Math.sign(ring1[1].x));
  });

  it('shortens long labels and draws curved branches', () => {
    expect(shorten('a'.repeat(40))).toHaveLength(LAYOUT.maxChars[1]);
    expect(shorten('short')).toBe('short');
    // specs/20261018-ui-overhaul (T073): 28 characters stay whole; the 29th is cut.
    expect(shorten('a'.repeat(28))).toBe('a'.repeat(28));
    expect(shorten('a'.repeat(29))).toBe(`${'a'.repeat(27)}…`);
    expect(LAYOUT.maxChars).toEqual({ 0: 24, 1: 28, 2: 28 });
    expect(linkPath({ x: 0, y: 0 }, { x: 100, y: 50 })).toMatch(/^M0\.0 0\.0 Q41\.0 20\.5 100\.0 50\.0$/);
  });
});

describe('maturity and real links (feature 20261002-second-brain-learning-cycle)', () => {
  const lesson = entry({ id: 'lesson', title: 'A lesson', kind: 'lesson', maturity: 'established', contested: true });
  const seedling = entry({ id: 'seed', title: 'A seedling', subjectKey: 'payments', tags: [] });
  const retired = entry({ id: 'old', title: 'A retired thought', maturity: 'retired', supersededBy: 'seed', subjectKey: 'legacy' });
  const downgraded = entry({ id: 'down', title: 'Downgraded before self-learning', status: 'downgraded', subjectKey: 'legacy' });

  it('a thought node carries its maturity and whether it is contested', () => {
    const root = buildMindMap([lesson, seedling], 'Incident memory');
    expect(findNode(root, thoughtId('lesson'))).toMatchObject({ maturity: 'established', contested: true });
    // A server that sends no maturity: the thought reads as a seedling.
    expect(findNode(root, thoughtId('seed'))).toMatchObject({ maturity: 'seedling', contested: false });
  });

  it('retired thoughts are left off the map by default, by maturity or by an old downgraded status', () => {
    const root = buildMindMap([lesson, seedling, retired, downgraded], 'Incident memory');
    expect(root.count).toBe(2);
    expect(findNode(root, thoughtId('old'))).toBeUndefined();
    expect(findNode(root, thoughtId('down'))).toBeUndefined();
    // A subject whose only thoughts are retired is not a branch at all.
    expect(findNode(root, 'subject:service:legacy')).toBeUndefined();
  });

  it('includeRetired puts them back, marked retired', () => {
    const root = buildMindMap([lesson, retired, downgraded], 'Incident memory', { includeRetired: true });
    expect(root.count).toBe(3);
    expect(findNode(root, thoughtId('old'))?.maturity).toBe('retired');
    expect(findNode(root, thoughtId('down'))?.maturity).toBe('retired');
  });

  it('a real link leads the related ring: the thought that replaced this one comes first', () => {
    // `shared` has more in common with `retired` by the heuristic (same subject, same incident)...
    const shared = entry({ id: 'shared', subjectKey: 'legacy', sourceIncidents: [INCIDENT_A] });
    const replaced = { ...retired, sourceIncidents: [INCIDENT_A] };
    // ...but the list says `seed` replaced it, and that is a fact, not a guess.
    expect(relatedThoughts(replaced, [replaced, shared, seedling]).map((e) => e.id)).toEqual(['seed', 'shared']);
    // And it reads the same from the other side.
    expect(relatedThoughts(seedling, [replaced, shared, seedling]).map((e) => e.id)).toEqual(['old']);
  });
});

describe('listGroupLabel (the list names a subject the way the map does)', () => {
  const UUID = '01a0fca6-72c8-73c3-99f5-f74fefc9bcf6';

  it('a thought filed under its incident is headed by the incident name, never the machine key', () => {
    const named = entry({ subjectType: 'other', subjectKey: `incident-${UUID}`, sourceIncidents: [INCIDENT_A] });
    expect(listGroupLabel(named)).toBe('Landfall 166');
    // The same name the map gives that subject.
    expect(listGroupLabel(named)).toBe(subjectLabel(named));
  });

  it('a machine-made subject from an incident (a hypothesis, a verification run) is headed by that incident too', () => {
    const hypothesis = entry({ subjectType: 'other', subjectKey: 'hypothesis-seq-27', sourceIncidents: [INCIDENT_A] });
    expect(listGroupLabel(hypothesis)).toBe('Landfall 166');
  });

  it('an old incident with no display id is named by a short id, not the whole one', () => {
    const old = entry({ subjectType: 'other', subjectKey: `incident-${UUID}`, sourceIncidents: [{ incidentId: UUID, incidentDisplayId: UUID }] });
    expect(listGroupLabel(old)).toBe('Incident 01a0fca6');
  });

  it('an old incident borrows the name another thought from the same incident carries', () => {
    const old = entry({ subjectType: 'other', subjectKey: `incident-${UUID}`, sourceIncidents: [{ incidentId: UUID, incidentDisplayId: UUID }] });
    const sibling = entry({ subjectType: 'other', subjectKey: 'hypothesis-seq-3', sourceIncidents: [{ incidentId: UUID, incidentDisplayId: 'Landfall 170' }] });
    const names = incidentNames([old, sibling]);
    expect(names.get(UUID)).toBe('Landfall 170');
    expect(listGroupLabel(old, names)).toBe('Landfall 170');
    // A raw id is never taken as a name.
    expect(incidentNames([old]).size).toBe(0);
  });

  it('with no source incident on record it is just "From an incident"', () => {
    expect(listGroupLabel(entry({ subjectType: 'other', subjectKey: `incident-${UUID}`, sourceIncidents: [] }))).toBe('From an incident');
  });

  it('no heading ever carries a raw id', () => {
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const cases = [
      entry({ subjectType: 'other', subjectKey: `incident-${UUID}`, sourceIncidents: [] }),
      entry({ subjectType: 'other', subjectKey: `incident-${UUID}`, sourceIncidents: [{ incidentId: UUID, incidentDisplayId: UUID }] }),
      entry({ subjectType: 'other', subjectKey: UUID }),
      entry({ subjectType: 'service', subjectKey: `svc-${UUID}` }),
    ];
    for (const e of cases) expect(listGroupLabel(e)).not.toMatch(uuid);
  });

  it('every other subject keeps its kind and name', () => {
    expect(listGroupLabel(entry({ subjectType: 'service', subjectKey: 'checkout-api' }))).toBe('Service: checkout-api');
    expect(listGroupLabel(entry({ subjectType: 'alert_pattern', subjectKey: '5xx-all-regions' }))).toBe('Alert pattern: 5xx-all-regions');
    // Added by hand, so no incident behind it: the name a person typed.
    expect(listGroupLabel(entry({ subjectType: 'other', subjectKey: 'release-process' }))).toBe('Other: release-process');
  });

  it('a name a person chose keeps its own name once an incident backs it, the same one the map uses', () => {
    const byHand = entry({ subjectType: 'other', subjectKey: 'release-process', createdByName: 'Dana', sourceIncidents: [INCIDENT_A] });
    expect(listGroupLabel(byHand)).toBe('Other: release-process');
    expect(listGroupLabel(byHand, new Map([[INCIDENT_A.incidentId, 'Landfall 166']]))).toBe('Other: release-process');
    // The map keeps the subject's own name for it too.
    expect(subjectLabel(byHand)).toBe('release-process');
  });
});

describe('the map and the list agree on what a subject is called', () => {
  const UUID = '01a0fca6-72c8-73c3-99f5-f74fefc9bcf6';
  const keys = [`incident-${UUID}`, 'hypothesis-seq-27', 'incident-review', 'release-process'];

  it('only the learning pass\'s own keys count as machine-made', () => {
    expect(keys.map(isMachineSubjectKey)).toEqual([true, true, false, false]);
  });

  it.each(keys)('%s reads the same in both, with and without a source incident', (key) => {
    for (const sourceIncidents of [[], [INCIDENT_A]]) {
      const e = entry({ subjectType: 'other', subjectKey: key, sourceIncidents });
      const list = listGroupLabel(e);
      if (sourceIncidents.length > 0) {
        // The list heading carries the kind word for a person's name ("Other: incident-review");
        // the map shows the bare name. Either way both name the same thing.
        expect(list === subjectLabel(e) || list === `Other: ${subjectLabel(e)}`).toBe(true);
      } else if (isMachineSubjectKey(key)) {
        expect(list).toBe('From an incident');
      } else {
        expect(list).toBe(`Other: ${key}`);
      }
    }
  });

  it('a hand-typed incident-review with a source keeps its own name on both', () => {
    const e = entry({ subjectType: 'other', subjectKey: 'incident-review', sourceIncidents: [INCIDENT_A] });
    expect(subjectLabel(e)).toBe('incident-review');
    expect(listGroupLabel(e)).toBe('Other: incident-review');
  });
});
