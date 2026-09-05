import { nip98, verifyEvent } from 'nostr-tools';
import { authHeaderFor } from '../src/nip98';
import { generateIdentity } from '../src/identity';
import { KIND_HTTP_AUTH } from '../src/constants';

describe('nip98 (T008)', () => {
  it('produces an Authorization header whose event commits to url, method and payload', async () => {
    const id = generateIdentity();
    const payload = { kinds: [40002], '#h': ['11111111-2222-4333-8444-555555555555'] };
    const { body, authorization } = await authHeaderFor('https://relay.example/query', 'POST', payload, id.secretKey);

    expect(body).toBe(JSON.stringify(payload));
    expect(authorization.startsWith('Nostr ')).toBe(true);

    const event = await nip98.unpackEventFromToken(authorization);
    expect(event.kind).toBe(KIND_HTTP_AUTH);
    expect(event.pubkey).toBe(id.pubkey);
    expect(verifyEvent(event)).toBe(true);
    expect(event.tags).toEqual(
      expect.arrayContaining([
        ['u', 'https://relay.example/query'],
        ['method', 'POST'],
        ['payload', nip98.hashPayload(payload)],
      ]),
    );
    await expect(nip98.validateEvent(event, 'https://relay.example/query', 'POST', payload)).resolves.toBe(true);
  });

  it('omits the payload tag and sends an empty body when there is no payload', async () => {
    const id = generateIdentity();
    const { body, authorization } = await authHeaderFor('https://relay.example/count', 'GET', undefined, id.secretKey);
    expect(body).toBe('');
    const event = await nip98.unpackEventFromToken(authorization);
    expect(event.tags.find((t) => t[0] === 'payload')).toBeUndefined();
  });

  it('a token is rejected when the url, method, body or time it committed to differs (tamper)', async () => {
    const id = generateIdentity();
    const payload = { kinds: [40002] };
    const { authorization } = await authHeaderFor('https://relay.example/query', 'POST', payload, id.secretKey);
    const event = await nip98.unpackEventFromToken(authorization);
    await expect(nip98.validateEvent(event, 'https://relay.example/events', 'POST', payload)).rejects.toThrow();
    await expect(nip98.validateEvent(event, 'https://relay.example/query', 'GET', payload)).rejects.toThrow();
    await expect(nip98.validateEvent(event, 'https://relay.example/query', 'POST', { kinds: [9] })).rejects.toThrow();
    const stale = { ...event, created_at: event.created_at - 3600 };
    await expect(nip98.validateEvent(stale, 'https://relay.example/query', 'POST', payload)).rejects.toThrow();
    // Re-tagging the token to a different URL breaks the signature: the relay's
    // signature check (verifyEvent) is what rejects it, not the tag comparison.
    // (JSON round trip: nostr-tools caches a passed verification on the event
    // object under a symbol, which an object spread would carry along.)
    const forged = JSON.parse(JSON.stringify({ ...event, tags: event.tags.map((t) => (t[0] === 'u' ? ['u', 'https://relay.example/events'] : t)) }));
    expect(verifyEvent(forged)).toBe(false);
  });
});
