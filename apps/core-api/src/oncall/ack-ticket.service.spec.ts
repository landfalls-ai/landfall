// ack-ticket.service.spec.ts — the ack ticket in isolation (feature 055, T007).
//
// The Testcontainers suite proves redemption end to end. What belongs HERE is
// everything about the credential itself that does not need a database: that a
// ticket only verifies under its own audience, that a token from any other
// family in this codebase is refused even though it is signed with the same
// key, and that every refusal — expired, forged, wrong family, malformed —
// looks identical from outside. The last one is a property of the SHAPE of a
// rejection on an unauthenticated route, which is exactly the kind of thing an
// integration test tends not to notice.
import { UnauthorizedException } from '@nestjs/common';
import type { AppConfigService } from '@landfall/config';
import { SignJWT, decodeJwt } from 'jose';
import { LANDFALL_SESSION_ISSUER } from '../onboarding/session-auth.guard';
import { ACK_TICKET_AUDIENCE, AckTicketService } from './ack-ticket.service';

const SECRET = 'test-session-secret-please-ignore';
/**
 * Feature 021's join-ticket audience (`EDGE_TICKET_AUDIENCE` in
 * `apps/core-api/src/edge/edge-share.service.ts`), inlined rather than imported
 * so this pure spec does not drag a Prisma-bound module into its graph. Nothing
 * here depends on the two staying in sync — the assertion is that ANY audience
 * other than the ack one is refused.
 */
const EDGE_TICKET_AUDIENCE = 'landfall-edge-ticket';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const RESPONDER = 'pd-user-7HQ2X';

function service(secret = SECRET): AckTicketService {
  return new AckTicketService({ authSessionSecret: secret } as unknown as AppConfigService);
}

/** Sign an arbitrary payload with the real key — for the negative cases. */
function forge(
  claims: Record<string, unknown>,
  opts: { audience?: string; issuer?: string; expiresAt?: number; secret?: string } = {},
): Promise<string> {
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(opts.issuer ?? LANDFALL_SESSION_ISSUER)
    .setAudience(opts.audience ?? ACK_TICKET_AUDIENCE)
    .setIssuedAt();
  return (opts.expiresAt ? jwt.setExpirationTime(opts.expiresAt) : jwt.setExpirationTime('24h')).sign(
    new TextEncoder().encode(opts.secret ?? SECRET),
  );
}

async function rejectionMessage(token: string): Promise<string> {
  try {
    await service().verifyAckTicket(token);
    throw new Error('expected verifyAckTicket to reject');
  } catch (e) {
    expect(e).toBeInstanceOf(UnauthorizedException);
    return (e as UnauthorizedException).message;
  }
}

describe('AckTicketService', () => {
  it('round-trips the three claims the redemption route needs', async () => {
    const svc = service();
    const token = await svc.mintAckTicket(INCIDENT, RESPONDER, 3);

    await expect(svc.verifyAckTicket(token)).resolves.toEqual({
      incidentId: INCIDENT,
      responderId: RESPONDER,
      resolutionSeq: 3,
    });
  });

  it('mints with the dedicated ack audience and a 24h expiry', async () => {
    const token = await service().mintAckTicket(INCIDENT, RESPONDER, 0);
    const payload = decodeJwt(token);

    expect(payload.aud).toBe(ACK_TICKET_AUDIENCE);
    expect(payload.iss).toBe(LANDFALL_SESSION_ISSUER);
    // 24h from issuance, per research.md R1 — assert the window, not a clock.
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(24 * 60 * 60);
  });

  it('refuses a token from another family signed with the SAME key', async () => {
    // The join ticket of feature 021 — same issuer, same secret, different
    // audience. Sharing a signing key across token families is only safe
    // because every verifier pins its own audience; this is that assertion.
    const joinTicket = await forge(
      { email: 'responder@example.com', slug: 'acme', incidentId: INCIDENT },
      { audience: EDGE_TICKET_AUDIENCE },
    );

    await expect(service().verifyAckTicket(joinTicket)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses an expired ticket', async () => {
    const expired = await forge(
      { incidentId: INCIDENT, responderId: RESPONDER, resolutionSeq: 1 },
      { expiresAt: Math.floor(Date.now() / 1000) - 60 },
    );

    await expect(service().verifyAckTicket(expired)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses a ticket signed with a different key', async () => {
    const foreign = await forge(
      { incidentId: INCIDENT, responderId: RESPONDER, resolutionSeq: 1 },
      { secret: 'a-different-deployments-secret' },
    );

    await expect(service().verifyAckTicket(foreign)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each([
    ['resolutionSeq as a string', { incidentId: INCIDENT, responderId: RESPONDER, resolutionSeq: '1' }],
    ['a fractional resolutionSeq', { incidentId: INCIDENT, responderId: RESPONDER, resolutionSeq: 1.5 }],
    ['no responderId', { incidentId: INCIDENT, resolutionSeq: 1 }],
    ['an empty incidentId', { incidentId: '', responderId: RESPONDER, resolutionSeq: 1 }],
  ])('refuses a validly-signed ticket with %s', async (_case, claims) => {
    // A good signature proves this deployment minted it, not that the payload
    // has the shape the caller is about to destructure.
    const token = await forge(claims);

    await expect(service().verifyAckTicket(token)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('reports every rejection cause with one identical message', async () => {
    // The redemption route is unauthenticated: a caller must not be able to
    // distinguish "this ticket expired" (a real one exists) from "this is
    // forged" (it does not).
    const messages = await Promise.all(
      [
        await forge(
          { incidentId: INCIDENT, responderId: RESPONDER, resolutionSeq: 1 },
          { expiresAt: Math.floor(Date.now() / 1000) - 60 },
        ),
        await forge(
          { incidentId: INCIDENT, responderId: RESPONDER, resolutionSeq: 1 },
          { secret: 'a-different-deployments-secret' },
        ),
        await forge({ incidentId: INCIDENT, responderId: RESPONDER, resolutionSeq: 1 }, { audience: 'landfall-edge' }),
        await forge({ incidentId: INCIDENT, responderId: RESPONDER, resolutionSeq: 1 }, { issuer: 'someone-else' }),
        await forge({ incidentId: INCIDENT, responderId: RESPONDER }),
        'not-a-jwt-at-all',
      ].map(rejectionMessage),
    );

    expect(new Set(messages).size).toBe(1);
  });

  it('refuses to mint a ticket that could never be redeemed', async () => {
    const svc = service();

    await expect(svc.mintAckTicket('', RESPONDER, 1)).rejects.toThrow();
    await expect(svc.mintAckTicket(INCIDENT, '', 1)).rejects.toThrow();
    await expect(svc.mintAckTicket(INCIDENT, RESPONDER, 1.5)).rejects.toThrow();
    await expect(svc.mintAckTicket(INCIDENT, RESPONDER, -1)).rejects.toThrow();
  });
});

describe('AckTicketService.mintAckLink', () => {
  /** The link the paging DM actually carries — base URL + route + ticket. */
  function linkService(publicBaseUrl: string): AckTicketService {
    return new AckTicketService({
      authSessionSecret: SECRET,
      publicBaseUrl,
    } as unknown as AppConfigService);
  }

  it('addresses the redemption route, carrying a ticket that verifies', async () => {
    const url = await linkService('https://api.example').mintAckLink('acme', INCIDENT, RESPONDER, 7);

    expect(url.startsWith(`https://api.example/o/acme/incidents/${INCIDENT}/oncall/ack/`)).toBe(true);
    // The tail is a real ticket, not a placeholder: it must survive verification
    // with the claims the route will act on.
    const ticket = url.slice(url.lastIndexOf('/') + 1);
    await expect(service().verifyAckTicket(ticket)).resolves.toEqual({
      incidentId: INCIDENT,
      responderId: RESPONDER,
      resolutionSeq: 7,
    });
  });

  it('does not double the slash when the configured base carries a trailing one', async () => {
    const url = await linkService('https://api.example/').mintAckLink('acme', INCIDENT, RESPONDER, 7);

    expect(url).toContain('https://api.example/o/acme/');
    expect(url).not.toContain('example//o/');
  });

  it('encodes the path segments rather than trusting them to be URL-safe', async () => {
    const url = await linkService('https://api.example').mintAckLink('a/b?c', INCIDENT, RESPONDER, 7);

    expect(url).toContain('/o/a%2Fb%3Fc/');
    // The slug cannot climb out of its own segment and repoint the link.
    expect(url).toContain(`/incidents/${INCIDENT}/oncall/ack/`);
  });

  it('mints a distinct link per responder and per round', async () => {
    const svc = linkService('https://api.example');

    const a = await svc.mintAckLink('acme', INCIDENT, RESPONDER, 7);
    const b = await svc.mintAckLink('acme', INCIDENT, 'pd-user-OTHER', 7);
    const c = await svc.mintAckLink('acme', INCIDENT, RESPONDER, 8);

    expect(new Set([a, b, c]).size).toBe(3);
  });

  it('refuses to build a link it could not mint a ticket for', async () => {
    await expect(linkService('https://api.example').mintAckLink('acme', INCIDENT, '', 7)).rejects.toThrow();
  });
});
