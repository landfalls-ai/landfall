import { attributionFromPayload, attributionLabel, looksLikeId } from './attribution';

describe('attributionLabel', () => {
  it('name only', () => expect(attributionLabel({ displayName: 'Ada' })).toBe('Ada'));
  it('name + agent label', () => expect(attributionLabel({ displayName: 'jhonny', edgeAgentLabel: 'edge-agent' })).toBe('jhonny · edge-agent'));
  it('guest tag last', () => expect(attributionLabel({ displayName: 'Vic', edgeAgentLabel: 'Claude Code', kind: 'guest' })).toBe('Vic · Claude Code (guest)'));
  it('agent label only does not repeat itself', () => expect(attributionLabel({ edgeAgentLabel: 'Claude Code' })).toBe('Claude Code'));
  it('nothing → neutral role word', () => {
    expect(attributionLabel({})).toBe('Investigator');
    expect(attributionLabel({ kind: 'agent' })).toBe('Agent');
  });
  it('never renders an id even when the payload only has one', () => {
    const p = { humanActorId: '019fb74a-99e5-7c32-8ef5-3151b77c87c4', edgeAgentLabel: 'edge-agent' };
    const out = attributionLabel(attributionFromPayload(p));
    expect(looksLikeId(out)).toBe(false);
    expect(out).toBe('edge-agent');
  });
});
