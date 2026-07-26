// redact.spec.ts — the no-secret / no-raw-id invariant (SC-006). redact() must
// strip token/secret-shaped fields and raw participant/actor ids, while leaving
// legitimate display names, kinds, and incidentId/seq intact.
import { redact } from '../src/redact';

describe('redact — secrets never surface (FR-013/SC-006)', () => {
  it('drops token/secret-shaped keys at any depth', () => {
    const out = redact({
      incidentId: 'inc-1',
      accessToken: 'eyJ...secret',
      nested: { client_secret: 'shh', refreshToken: 'r', ok: 'keep' },
      list: [{ apiKey: 'k', label: 'visible' }],
      authorization: 'Bearer abc',
    }) as Record<string, unknown>;
    const flat = JSON.stringify(out).toLowerCase();
    expect(flat).not.toContain('secret');
    expect(flat).not.toContain('eyj');
    expect(flat).not.toContain('bearer');
    expect(flat).not.toContain('apikey');
    expect((out.nested as Record<string, unknown>).ok).toBe('keep');
    expect((out.list as Array<Record<string, unknown>>)[0].label).toBe('visible');
  });

  it('drops raw participant/actor id keys but keeps incidentId, seq, displayName, kind', () => {
    const out = redact({
      incidentId: 'inc-1',
      seq: 7,
      who: 'Ada Lovelace',
      kind: 'member',
      humanActorId: '11111111-2222-3333-4444-555555555555',
      agentInstanceId: 'aaaa-bbbb',
      actorId: 'kc-sub',
      sub: 'kc-sub',
      userId: 'u1',
      tenantId: 'tenant-A',
    }) as Record<string, unknown>;
    expect(out.incidentId).toBe('inc-1');
    expect(out.seq).toBe(7);
    expect(out.who).toBe('Ada Lovelace');
    expect(out.kind).toBe('member');
    expect(out.humanActorId).toBeUndefined();
    expect(out.agentInstanceId).toBeUndefined();
    expect(out.actorId).toBeUndefined();
    expect(out.sub).toBeUndefined();
    expect(out.userId).toBeUndefined();
    expect(out.tenantId).toBeUndefined();
  });

  it('is pure — returns a clone and does not mutate its input', () => {
    const input = { a: 1, secret: 'x', nested: { b: 2 } };
    const out = redact(input) as Record<string, unknown>;
    expect(input.secret).toBe('x'); // original untouched
    expect(out).not.toBe(input);
    expect((out.nested as Record<string, unknown>)).not.toBe(input.nested);
  });
});
