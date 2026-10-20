// mindmap.ts: incident memory as a mind map (operator, 2026-10-02).
//
// Pure: no React, no DOM. Two things live here.
//
//   buildMindMap   turns the flat list of memory entries into a tree a person can
//                  drill into: the organization, then what kind of thing a thought
//                  is about, then the thing itself, then the thoughts. A thought's
//                  own children are what it connects to: the incidents it came
//                  from and the other thoughts it is related to.
//
//   layoutMindMap  places one focused node at the centre and the next two levels
//                  on two rings around it. Only two levels are ever drawn. A map
//                  that shows everything stops being readable somewhere past
//                  eighty nodes; drilling re-centres instead of zooming out.
//
// The page draws what these return and nothing else, so both are unit-tested.

import type { GrandboEntry, Maturity, MemorySubjectType } from '../../api';
import { incidentLabel, isRetired, learned } from './belief';

export { incidentLabel };

export type MapNodeKind = 'root' | 'category' | 'subject' | 'thought' | 'incident' | 'more';

export interface MapNode {
  /** Stable across rebuilds, so a focused node survives a refetch. */
  id: string;
  kind: MapNodeKind;
  label: string;
  /** How many thoughts sit under this node (1 for a thought). */
  count: number;
  category?: MemorySubjectType;
  children: MapNode[];
  /** The memory entry, on a thought. */
  entry?: GrandboEntry;
  /** On a thought: how far incident memory trusts it (seedling, growing, established, retired). */
  maturity?: Maturity;
  /** On a thought: another thought contradicts it. */
  contested?: boolean;
  /** The incident, on an incident node. */
  incidentId?: string;
  /** On a "+N more" node: the node to focus to see the rest. */
  targetId?: string;
}

export const CATEGORY_ORDER: readonly MemorySubjectType[] = ['service', 'dependency', 'alert_pattern', 'vendor', 'runbook', 'other'];

export const CATEGORY_LABEL: Record<MemorySubjectType, string> = {
  service: 'Services',
  dependency: 'Dependencies',
  alert_pattern: 'Alert patterns',
  vendor: 'Vendors',
  runbook: 'Runbooks',
  other: 'From incidents',
};

export const ROOT_ID = 'root';
const categoryId = (c: MemorySubjectType): string => `category:${c}`;
const subjectId = (c: MemorySubjectType, key: string): string => `subject:${c}:${key}`;
export const thoughtId = (entryId: string): string => `thought:${entryId}`;

/**
 * A subject key the learning pass made up (`incident-<uuid>`, `hypothesis-seq-27`), as opposed
 * to a name a person typed ("release-process", even "incident-review"). The map and the list
 * both decide with this one test, so they always agree on what a subject is called.
 */
export function isMachineSubjectKey(key: string): boolean {
  return /^incident-[0-9a-f-]{8,}/i.test(key) || /^hypothesis-seq-\d+$/i.test(key);
}

/**
 * What a subject is called on the map. Entries filed under the incident they came
 * from carry a machine key (`incident-<uuid>`); the incident's display id reads
 * better and is what the rest of the product calls it.
 */
export function subjectLabel(entry: GrandboEntry): string {
  if (entry.subjectType === 'other' && isMachineSubjectKey(entry.subjectKey) && entry.sourceIncidents[0]) {
    return incidentLabel(entry.sourceIncidents[0].incidentDisplayId);
  }
  return entry.subjectKey;
}
const ANY_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const UUID_START = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

/** What one subject kind is called in a group heading ("Service: checkout-api"). */
const SUBJECT_KIND_WORD: Record<MemorySubjectType, string> = {
  service: 'Service',
  dependency: 'Dependency',
  alert_pattern: 'Alert pattern',
  vendor: 'Vendor',
  runbook: 'Runbook',
  other: 'Other',
};

/**
 * The names of incidents the entries already carry, by incident id. An old
 * incident has no display id and appears under its raw id on one thought while
 * another thought from the same incident carries the real name; the list names
 * a group by the better of the two (specs/20261018-ui-overhaul, T073).
 */
export function incidentNames(entries: readonly GrandboEntry[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const entry of entries) {
    for (const source of entry.sourceIncidents) {
      if (source.incidentDisplayId && !UUID_START.test(source.incidentDisplayId)) names.set(source.incidentId, source.incidentDisplayId);
    }
  }
  return names;
}

/**
 * The heading a thought is listed under (specs/20261018-ui-overhaul, T073). A
 * thought that came from an incident and was filed under nothing in particular
 * (kind `other`, with a machine-made key such as `incident-<uuid>` or
 * `hypothesis-seq-27`) is headed by that incident's name ("Landfall 166"), the
 * name the map gives it. `names` lets one thought borrow the name another
 * thought from the same incident carries. An incident with no name on record is
 * "Incident 01a0fca6", never the whole id, and no heading ever prints a raw id.
 * Every other subject keeps its kind and name ("Service: checkout-api").
 */
export function listGroupLabel(entry: GrandboEntry, names?: ReadonlyMap<string, string>): string {
  const source = entry.sourceIncidents[0];
  // Only a machine-made key is named after its incident. A thought a person filed
  // under their own name ("release-process") keeps it even once an incident backs it.
  if (entry.subjectType === 'other' && isMachineSubjectKey(entry.subjectKey)) {
    if (!source) return 'From an incident';
    return names?.get(source.incidentId) ?? incidentLabel(source.incidentDisplayId);
  }
  const key = entry.subjectKey.replace(ANY_UUID, (id) => id.slice(0, 8));
  return `${SUBJECT_KIND_WORD[entry.subjectType] ?? entry.subjectType}: ${key}`;
}

/**
 * How strongly two thoughts are connected. A real link counts most: the list
 * says when one thought replaced another (`supersededBy`), and that pair always
 * leads the related ring. The list carries no other links (a thought's full set
 * is in its why panel), so the rest is what the two have in common: a shared
 * source incident, the same subject, shared tags.
 */
export function relatedness(a: GrandboEntry, b: GrandboEntry): number {
  if (a.id === b.id) return 0;
  let score = 0;
  if (a.supersededBy === b.id || b.supersededBy === a.id) score += 10;
  const incidents = new Set(a.sourceIncidents.map((s) => s.incidentId));
  if (b.sourceIncidents.some((s) => incidents.has(s.incidentId))) score += 3;
  if (a.subjectType === b.subjectType && a.subjectKey === b.subjectKey) score += 2;
  const tags = new Set(a.tags.map((t) => t.toLowerCase()));
  const shared = b.tags.filter((t) => tags.has(t.toLowerCase())).length;
  if (shared >= 2) score += Math.min(shared, 4) * 0.5;
  return score;
}

export function relatedThoughts(entry: GrandboEntry, all: readonly GrandboEntry[], limit = 6): GrandboEntry[] {
  return all
    .map((other) => ({ other, score: relatedness(entry, other) }))
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score || y.other.updatedAt.localeCompare(x.other.updatedAt))
    .slice(0, limit)
    .map((x) => x.other);
}

function thoughtNode(entry: GrandboEntry, all: readonly GrandboEntry[]): MapNode {
  const children: MapNode[] = [];
  for (const source of entry.sourceIncidents) {
    children.push({ id: `incident:${entry.id}:${source.incidentId}`, kind: 'incident', label: incidentLabel(source.incidentDisplayId), count: 0, incidentId: source.incidentId, children: [] });
  }
  for (const other of relatedThoughts(entry, all)) {
    // A related thought is a way across the map, not a subtree: focusing it re-centres on that thought.
    children.push({ id: `related:${entry.id}:${other.id}`, kind: 'thought', label: other.title, count: 1, category: other.subjectType, entry: other, ...trust(other), targetId: thoughtId(other.id), children: [] });
  }
  return { id: thoughtId(entry.id), kind: 'thought', label: entry.title, count: 1, category: entry.subjectType, entry, ...trust(entry), children };
}

function trust(entry: GrandboEntry): { maturity: Maturity; contested: boolean } {
  const l = learned(entry);
  return { maturity: l.maturity, contested: l.contested };
}

export interface MindMapOptions {
  /** Retired thoughts are left off the map unless this is set: the map is what incident memory holds now. */
  includeRetired?: boolean;
}

/** The whole tree. `rootLabel` is the organization's name. */
export function buildMindMap(all: readonly GrandboEntry[], rootLabel: string, options: MindMapOptions = {}): MapNode {
  const entries = options.includeRetired ? all : all.filter((e) => !isRetired(e));
  const categories: MapNode[] = [];
  for (const category of CATEGORY_ORDER) {
    const inCategory = entries.filter((e) => e.subjectType === category);
    if (inCategory.length === 0) continue;
    if (category === 'other') {
      // Thoughts that were filed under nothing in particular carry machine-made
      // subject keys, one thought each. A level of those is noise: the thoughts
      // hang straight off the category, newest first.
      const thoughts = [...inCategory].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((e) => thoughtNode(e, entries));
      categories.push({ id: categoryId(category), kind: 'category', label: CATEGORY_LABEL[category], count: inCategory.length, category, children: thoughts });
      continue;
    }
    const bySubject = new Map<string, GrandboEntry[]>();
    for (const entry of inCategory) {
      const list = bySubject.get(entry.subjectKey) ?? [];
      list.push(entry);
      bySubject.set(entry.subjectKey, list);
    }
    const subjects: MapNode[] = [...bySubject.entries()]
      .map(([key, list]) => {
        const sorted = [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        return {
          id: subjectId(category, key),
          kind: 'subject' as const,
          label: subjectLabel(sorted[0]),
          count: sorted.length,
          category,
          children: sorted.map((e) => thoughtNode(e, entries)),
        };
      })
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    categories.push({ id: categoryId(category), kind: 'category', label: CATEGORY_LABEL[category], count: inCategory.length, category, children: subjects });
  }
  return { id: ROOT_ID, kind: 'root', label: rootLabel, count: entries.length, children: categories };
}

/** Depth-first search by id. */
export function findNode(root: MapNode, id: string): MapNode | undefined {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return undefined;
}

/** The chain from the root to `id`, inclusive: the breadcrumb. Empty when the id is not in the tree. */
export function pathTo(root: MapNode, id: string): MapNode[] {
  if (root.id === id) return [root];
  for (const child of root.children) {
    // A related thought is a link, not a place: never route a breadcrumb through one.
    if (child.targetId) continue;
    const below = pathTo(child, id);
    if (below.length > 0) return [root, ...below];
  }
  return [];
}

// ── Layout ───────────────────────────────────────────────────────────────────

export interface PlacedNode {
  node: MapNode;
  /** Centre of the node, in map units; the focus sits at (0, 0). */
  x: number;
  y: number;
  ring: 0 | 1 | 2;
  width: number;
  height: number;
  /** The label as drawn (shortened to fit). */
  text: string;
  parentId?: string;
}

export interface MapLink {
  from: string;
  to: string;
  ring: 1 | 2;
}

export interface MindMapLayout {
  nodes: PlacedNode[];
  links: MapLink[];
  /** Half-extents the page should show: the view box is [-halfWidth, -halfHeight, 2*halfWidth, 2*halfHeight]. */
  halfWidth: number;
  halfHeight: number;
}

export const LAYOUT = {
  /**
   * The view is always this big, in map units, so the map never jumps in scale as a person drills.
   * specs/20261018-ui-overhaul (T073): wider than it was (446), because a label may now run to 28
   * characters before it is shortened and the map takes the page's full width.
   */
  halfWidth: 548,
  halfHeight: 300,
  ring1: { rx: 224, ry: 150 },
  ring2: { rx: 436, ry: 252 },
  /** One roomier ring, for a focus whose branches have nothing of their own to show. */
  ringAlone: { rx: 310, ry: 172 },
  /** Up to this many branches fit on that one ring; more alternate between the two. */
  aloneUpTo: 8,
  /** At most this many nodes around the centre before "+N more". */
  maxChildren: 12,
  /** With more first-ring nodes than this, the second ring holds the overflow instead of grandchildren. */
  grandchildrenUpTo: 6,
  maxGrandchildrenPerChild: 3,
  maxSecondRing: 12,
  charWidth: 6.4,
  /** Characters a label keeps before it is cut; the full text stays in the node's title. */
  maxChars: { 0: 24, 1: 28, 2: 28 } as Record<0 | 1 | 2, number>,
} as const;

export function shorten(label: string, maxChars: number = LAYOUT.maxChars[1]): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars - 1).trimEnd()}…`;
}

function box(node: MapNode, ring: 0 | 1 | 2): { width: number; height: number; text: string } {
  const text = shorten(node.label, LAYOUT.maxChars[ring]);
  const padding = ring === 0 ? 40 : 26;
  const badge = node.kind === 'category' || node.kind === 'subject' || node.kind === 'root' ? 22 : 0;
  // The outer ring's labels are set a little smaller (11.5px against 12.5px), so they need less room.
  const charWidth = ring === 2 ? LAYOUT.charWidth * 0.92 : LAYOUT.charWidth;
  return { width: Math.max(64, Math.round(text.length * charWidth + padding + badge)), height: ring === 0 ? 44 : ring === 1 ? 34 : 28, text };
}

function moreNode(parent: MapNode, hidden: number): MapNode {
  return { id: `more:${parent.id}`, kind: 'more', label: `+${hidden} more`, count: hidden, targetId: parent.id, children: [] };
}

/** How many pages of first-ring nodes a focus has (1 unless it has more branches than fit). */
export function pageCount(focus: MapNode): number {
  return focus.children.length > LAYOUT.maxChildren ? Math.ceil(focus.children.length / (LAYOUT.maxChildren - 1)) : 1;
}

interface Ellipse {
  rx: number;
  ry: number;
}

interface Slot {
  node: MapNode;
  ring: 1 | 2;
  on: Ellipse;
  angle: number;
  width: number;
  height: number;
  text: string;
  parentId: string;
}

/**
 * Push neighbours on one ring apart until their boxes clear each other. Labels are
 * wide and short, so two nodes need a lot of room side by side (top and bottom of
 * the ellipse) and little when stacked (its sides); the room needed follows the angle.
 */
function spread(slots: Slot[], ring: Ellipse): void {
  if (slots.length < 2) return;
  const order = [...slots].sort((a, b) => a.angle - b.angle);
  for (let pass = 0; pass < 60; pass += 1) {
    let moved = false;
    for (let i = 0; i < order.length; i += 1) {
      const a = order[i];
      const b = order[(i + 1) % order.length];
      const wrap = i === order.length - 1 ? 2 * Math.PI : 0;
      const gap = b.angle + wrap - a.angle;
      const mid = a.angle + gap / 2;
      const radius = Math.hypot(ring.rx * Math.sin(mid), ring.ry * Math.cos(mid));
      const needed = Math.abs(Math.sin(mid)) * ((a.width + b.width) / 2 + 12) + Math.abs(Math.cos(mid)) * ((a.height + b.height) / 2 + 10);
      const shortfall = needed - gap * radius;
      if (shortfall > 0.5) {
        const push = shortfall / (2 * radius);
        a.angle -= push;
        b.angle += push;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

/**
 * Place `focus` at the centre, its children on the first ring and, when there is
 * room, their children on the second. Angles are handed out in proportion to how
 * much each child has to show, so a busy branch gets a wide wedge and its own
 * children stay next to it. A focus with many children and no room for
 * grandchildren uses both rings for the children, alternating, so they still fit.
 */
export function layoutMindMap(focus: MapNode, page = 0): MindMapLayout {
  const nodes: PlacedNode[] = [];
  const links: MapLink[] = [];
  const view = { halfWidth: LAYOUT.halfWidth, halfHeight: LAYOUT.halfHeight };
  nodes.push({ node: focus, x: 0, y: 0, ring: 0, ...box(focus, 0) });

  let children = focus.children;
  if (children.length > LAYOUT.maxChildren) {
    // Too many branches for one view: show a page of them, and a "+N more" node
    // that points back at the focus. The page treats that as "show the next page".
    const size = LAYOUT.maxChildren - 1;
    const pages = Math.ceil(children.length / size);
    const current = ((page % pages) + pages) % pages;
    const shown = children.slice(current * size, current * size + size);
    children = [...shown, moreNode(focus, focus.children.length - shown.length)];
  }
  const n = children.length;
  if (n === 0) return { nodes, links, ...view };

  const showGrandchildren = n <= LAYOUT.grandchildrenUpTo;
  const perChild = showGrandchildren ? Math.max(1, Math.min(LAYOUT.maxGrandchildrenPerChild, Math.floor(LAYOUT.maxSecondRing / n))) : 0;
  const second: MapNode[][] = children.map((child) => {
    if (!showGrandchildren || child.kind === 'more' || child.targetId) return [];
    if (child.children.length <= perChild) return child.children;
    const shown = child.children.slice(0, Math.max(1, perChild - 1));
    return [...shown, moreNode(child, child.children.length - shown.length)];
  });

  const weights = children.map((_, i) => 1 + second[i].length * 0.7);
  const total = weights.reduce((a, b) => a + b, 0);
  const wedge = (i: number): number => (2 * Math.PI * weights[i]) / total;
  // Two branches read best left and right; any other number starts at the top.
  let angle = (n === 2 ? 0 : -Math.PI / 2) - wedge(0) / 2;

  // Where the children sit. With grandchildren to show: the first ring. With none:
  // one roomier ring while they fit, otherwise both rings, alternating, so a dozen
  // labels still clear each other.
  const anyGrandchildren = second.some((list) => list.length > 0);
  const childEllipse = (i: number): { ring: 1 | 2; on: Ellipse } => {
    if (anyGrandchildren) return { ring: 1, on: LAYOUT.ring1 };
    if (n <= LAYOUT.aloneUpTo) return { ring: 1, on: LAYOUT.ringAlone };
    return i % 2 === 1 ? { ring: 2, on: LAYOUT.ring2 } : { ring: 1, on: LAYOUT.ring1 };
  };

  const byEllipse = new Map<Ellipse, Slot[]>();
  const put = (slot: Slot): void => {
    const list = byEllipse.get(slot.on) ?? [];
    list.push(slot);
    byEllipse.set(slot.on, list);
  };
  children.forEach((child, i) => {
    const span = wedge(i);
    const mid = angle + span / 2;
    const where = childEllipse(i);
    put({ node: child, ...where, angle: mid, parentId: focus.id, ...box(child, where.ring) });
    const grand = second[i];
    const usable = Math.min(span * 0.8, Math.PI * 0.9);
    grand.forEach((g, k) => {
      const t = grand.length === 1 ? 0 : k / (grand.length - 1) - 0.5;
      put({ node: g, ring: 2, on: LAYOUT.ring2, angle: mid + t * usable, parentId: child.id, ...box(g, 2) });
    });
    angle += span;
  });

  for (const [ellipse, slots] of byEllipse) {
    spread(slots, ellipse);
    for (const slot of slots) {
      nodes.push({ node: slot.node, x: Math.cos(slot.angle) * ellipse.rx, y: Math.sin(slot.angle) * ellipse.ry, ring: slot.ring, width: slot.width, height: slot.height, text: slot.text, parentId: slot.parentId });
      links.push({ from: slot.parentId, to: slot.node.id, ring: slot.ring });
    }
  }
  return { nodes, links, ...view };
}

/** A curved branch from one node to another: thicker near the centre, like a drawn mind map. */
export function linkPath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  // Pull the control point toward the centre so branches fan out instead of crossing in straight lines.
  const cx = mx * 0.82;
  const cy = my * 0.82;
  const r = (v: number): string => v.toFixed(1);
  return `M${r(from.x)} ${r(from.y)} Q${r(cx)} ${r(cy)} ${r(to.x)} ${r(to.y)}`;
}
