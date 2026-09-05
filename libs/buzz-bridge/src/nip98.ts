// nip98.ts — NIP-98 HTTP authentication for relay calls (feature
// 20260905-104436-buzz-acp-integration, contracts/buzz-relay-events.md
// "Authentication").
//
// Every relay HTTP call carries `Authorization: Nostr <base64 kind-27235 event>`
// whose tags commit to the URL, the method and the sha256 of the JSON body, so a
// captured header cannot be replayed against another URL or with another body.
// nostr-tools hashes `JSON.stringify(payload)`; callers MUST send exactly that
// string as the request body, which is why the helper returns both.
import { finalizeEvent, nip98 } from 'nostr-tools';
import { secretKeyBytes } from './identity';

export interface Nip98Request {
  /** The exact string to send as the HTTP body. */
  body: string;
  /** The exact `Authorization` header value. */
  authorization: string;
}

export async function authHeaderFor(
  url: string,
  method: 'POST' | 'GET' | 'PUT',
  payload: unknown,
  secretKeyHex: string,
): Promise<Nip98Request> {
  const sk = secretKeyBytes(secretKeyHex);
  const authorization = await nip98.getToken(
    url,
    method,
    (template) => finalizeEvent(template, sk),
    true,
    payload === undefined ? undefined : (payload as Record<string, unknown>),
  );
  return { body: payload === undefined ? '' : JSON.stringify(payload), authorization };
}
