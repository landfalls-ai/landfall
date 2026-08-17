import { findEdgeWidgetBySeq, projectEdgeWidgets } from './projectEdgeWidgets';
import { looksLikeId } from '../lib/attribution';

const UUID = '019fb74a-99e5-7c32-8ef5-3151b77c87c4';
const w = (seq: number, title: string, value: number, extra: Record<string, unknown> = {}) => ({
  seq,
  type: 'edge.widget',
  payload: {
    humanActorId: UUID,
    agentInstanceId: 'a1',
    edgeAgentLabel: 'edge-agent',
    displayName: 'jhonny',
    kind: 'member',
    widgetType: 'stat',
    title,
    data: { value },
    ...extra,
  },
});

describe('projectEdgeWidgets', () => {
  it('names the contributor, never the id (FR-001)', () => {
    const [vm] = projectEdgeWidgets([w(5, 'Run outcome', 0)]);
    expect(vm.resource).toBe('shared by jhonny · edge-agent');
    expect(looksLikeId(vm.resource ?? '')).toBe(false);
    expect(vm.attribution).toEqual({ displayName: 'jhonny', edgeAgentLabel: 'edge-agent', kind: 'member' });
    expect(vm.sourceSeq).toBe(5);
  });

  it('a payload with no name falls back to the agent label, still no id', () => {
    const [vm] = projectEdgeWidgets([w(1, 'x', 1, { displayName: undefined })]);
    expect(vm.resource).toBe('shared by edge-agent');
  });

  it('same contributor + same title supersede: latest is the card, older are versions (FR-019)', () => {
    const vms = projectEdgeWidgets([w(10, 'Log volume', 20), w(11, 'Other', 1), w(20, 'Log volume', 19.7)]);
    expect(vms.map((v) => v.title)).toEqual(['Other', 'Log volume']);
    const lv = vms[1];
    expect(lv.sourceSeq).toBe(20);
    expect(lv.data).toEqual({ value: 19.7 });
    expect(lv.versions?.map((v) => v.sourceSeq)).toEqual([10]);
  });

  it('different contributors keep separate cards with the same title', () => {
    const other = w(30, 'Log volume', 5, { humanActorId: 'u-2', displayName: 'Ada' });
    const vms = projectEdgeWidgets([w(10, 'Log volume', 20), other]);
    expect(vms).toHaveLength(2);
  });

  it('narrows to one member', () => {
    const other = w(30, 'Z', 5, { humanActorId: 'u-2', displayName: 'Ada' });
    expect(projectEdgeWidgets([w(1, 'A', 1), other], UUID)).toHaveLength(1);
  });

  it('findEdgeWidgetBySeq follows a superseded seq to the current card', () => {
    const vms = projectEdgeWidgets([w(10, 'Log volume', 20), w(20, 'Log volume', 19.7)]);
    expect(findEdgeWidgetBySeq(vms, 10)?.sourceSeq).toBe(20);
    expect(findEdgeWidgetBySeq(vms, 99)).toBeUndefined();
  });
});
