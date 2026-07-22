// refresh-artifact.spec.ts — US4 refresh semantics + US5 versioned artifact
// domain logic (T040/T041 + T045/T046/T047).

import {
  DashboardArtifact,
  WidgetRefresher,
  type ExecutionResult,
  type LayoutCell,
  type Provenance,
  type RefreshPublisher,
  type WidgetDef,
} from '../src';

const prov: Provenance = { moduleId: 'mod_1', hash: 'sha256:x', pluginCalls: [{ source: 'cloudwatch', operation: 'getMetricData', fetchedAt: 't' }] };
const ok = (series: number[]): ExecutionResult => ({ outcome: 'ok', data: { series }, provenance: prov, resourceUsage: { wallMs: 1 } });
const err = (): ExecutionResult => ({ outcome: 'error', error: { kind: 'timeout', message: 'boom' }, provenance: prov, resourceUsage: { wallMs: 1 } });

class CapturePublisher implements RefreshPublisher {
  data: Array<{ id: string; series: number[] }> = [];
  errors: Array<{ id: string; kind: string; stale?: number[] }> = [];
  onData(id: string, d: { series: number[] }): void {
    this.data.push({ id, series: d.series });
  }
  onError(id: string, e: { kind: string }, stale: { series: number[] } | undefined): void {
    this.errors.push({ id, kind: e.kind, stale: stale?.series });
  }
}

describe('US4 — realtime refresh semantics', () => {
  it('T040: a successful refresh publishes the produced data to viewers', async () => {
    const pub = new CapturePublisher();
    const r = new WidgetRefresher('w1', async () => ok([1, 2, 3]), pub);
    await r.tick();
    expect(pub.data).toEqual([{ id: 'w1', series: [1, 2, 3] }]);
    expect(pub.errors).toHaveLength(0);
  });

  it('T041: successive refreshes push each update; a failed refresh degrades to stale-with-error', async () => {
    const pub = new CapturePublisher();
    const results = [ok([1]), ok([2]), err()];
    let i = 0;
    const r = new WidgetRefresher('w1', async () => results[i++], pub);

    await r.tick(); // ok [1]
    await r.tick(); // ok [2] -> last good
    await r.tick(); // error -> stale with last good [2]

    expect(pub.data.map((d) => d.series)).toEqual([[1], [2]]);
    expect(pub.errors).toHaveLength(1);
    expect(pub.errors[0]).toMatchObject({ id: 'w1', kind: 'timeout', stale: [2] });
    expect(r.hasLastGood()).toBe(true);
  });
});

describe('US5 — versioned dashboard artifact', () => {
  const widget = (id: string): WidgetDef => ({ id, type: 'chart', title: id, moduleId: `mod_${id}`, hash: 'sha256:x', dataContractRef: 'chart@1' });
  const layout = (id: string): LayoutCell[] => [{ widgetId: id, x: 0, y: 0, w: 6, h: 4 }];

  it('T045: build = v1, modify = v2; both retrievable; events form the timeline', () => {
    const a = new DashboardArtifact('art_1', 'inc_1', 'tenant_a', 'agent', '2026-07-22T00:00:00Z');
    const v1 = a.commitVersion([widget('a')], layout('a'), 'agent', '2026-07-22T00:00:01Z');
    const v2 = a.commitVersion([widget('a'), widget('b')], [...layout('a'), ...layout('b')], 'user-1', '2026-07-22T00:00:02Z');

    expect([v1, v2]).toEqual([1, 2]);
    expect(a.currentVersionNumber()).toBe(2);
    expect(a.listVersions()).toHaveLength(2);
    // timeline = created + 2 version events (what core-api appends to the incident timeline)
    expect(a.timeline().map((e) => e.kind)).toEqual(['dashboard.created', 'dashboard.version.created', 'dashboard.version.created']);
  });

  it('T046: replay an earlier version returns its layout + widget defs (with provenance)', () => {
    const a = new DashboardArtifact('art_1', 'inc_1', 'tenant_a', 'agent', 't0');
    a.commitVersion([widget('a')], layout('a'), 'agent', 't1');
    a.commitVersion([widget('a'), widget('b')], [...layout('a'), ...layout('b')], 'user-1', 't2');

    const replayed = a.projectVersion(1)!;
    expect(replayed.version).toBe(1);
    expect(replayed.widgets.map((w) => w.id)).toEqual(['a']);
    // provenance: each widget links to its signed module
    expect(replayed.widgets[0]).toMatchObject({ moduleId: 'mod_a', hash: 'sha256:x' });
    // the current projection still has both
    expect(a.projectVersion()!.widgets.map((w) => w.id)).toEqual(['a', 'b']);
  });

  it('T047: versions are monotonic and ordered (no lost update)', () => {
    const a = new DashboardArtifact('art_1', 'inc_1', 'tenant_a', 'agent', 't0');
    const versions = [widget('a'), widget('b'), widget('c')].map((w, i) => a.commitVersion([w], layout(w.id), 'agent', `t${i + 1}`));
    expect(versions).toEqual([1, 2, 3]);
    expect(a.listVersions().map((v) => v.version)).toEqual([1, 2, 3]);
  });
});
