// slack-signature.guard.spec.ts — the inbound chat-bridge trust boundary
// (Landfall Edge US8, T197/T198).
//
// The properties asserted here are the four this guard inherited from
// `PagerDutySignatureGuard`/`OpsgenieWebhookGuard` and MUST NOT LOSE, plus the
// one thing that is genuinely new. Each is checked because its failure is
// invisible:
//
//   1. THE REFUSAL IS UNIFORM. A distinguishable refusal turns this route into
//      an oracle for which organizations have connected Slack.
//   2. CHEAP CHECKS RUN FIRST. A flood must be shed before Postgres.
//   3. IT FAILS CLOSED, and the common case — an org with a bot token and no
//      signing secret — is a refusal.
//   4. THE EXACT BYTES ARE VERIFIED. A re-serialized form body fails every
//      signature, and it fails looking like a customer's misconfiguration.
//   5. (NEW) THE REPLAY WINDOW. What is behind this route is a VOTE.

import type { ExecutionContext } from '@nestjs/common';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { computeSlackSignature, SLACK_SIGNATURE_HEADER, SLACK_TIMESTAMP_HEADER } from '@landfall/triggers';
import {
  SLACK_AUDIT_SOURCE,
  SlackSignatureGuard,
  type SlackInteractivityRequest,
} from './slack-signature.guard';
import type { SlackWebhookSecrets } from './slack-secrets';
import type { WebhookRejectionAudit } from './webhook-rejection-audit';

const SECRET = 'slack-signing-secret-value';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const SLUG = 'acme';
const PAYLOAD = {
  type: 'block_actions',
  team: { id: 'T0ACME' },
  channel: { id: 'C0INC' },
  user: { id: 'U0DANA' },
  actions: [{ action_id: 'landfall-vote:support', value: 'p-1' }],
};

function bodyOf(payload: unknown = PAYLOAD): string {
  return new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
}

function request(
  overrides: {
    body?: string;
    secret?: string;
    timestamp?: string;
    signature?: string;
    slug?: string;
  } = {},
): SlackInteractivityRequest {
  const body = overrides.body ?? bodyOf();
  const timestamp = overrides.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature =
    overrides.signature ?? computeSlackSignature(overrides.secret ?? SECRET, timestamp, body);
  return {
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      [SLACK_TIMESTAMP_HEADER]: timestamp,
      [SLACK_SIGNATURE_HEADER]: signature,
    },
    params: { slug: overrides.slug ?? SLUG },
    ip: '203.0.113.7',
    rawBody: Buffer.from(body, 'utf8'),
  };
}

function contextFor(req: SlackInteractivityRequest): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
}

/** A Prisma double recording every tenant resolution it is asked for. The
 * lookup goes through the SECURITY DEFINER resolver (`$queryRaw`), not a bare
 * `organization.findFirst` — a bare read matches ZERO rows under FORCE RLS and
 * would refuse every correctly-signed delivery (#1166's class). */
function prismaStub(match: boolean) {
  const calls: unknown[] = [];
  return {
    calls,
    $queryRaw: jest.fn(async (_strings: unknown, ...values: unknown[]) => {
      calls.push(values[0]);
      return match ? [{ id: ORG_ID, slug: SLUG }] : [];
    }),
  };
}

function secretsStub(secrets: string[]) {
  const forTenant = jest.fn(async () => secrets);
  return { stub: { forTenant } as unknown as SlackWebhookSecrets, forTenant };
}

function auditStub() {
  const record = jest.fn(async () => undefined);
  return { stub: { record } as unknown as WebhookRejectionAudit, record };
}

function guardWith(options: { orgFound?: boolean; secrets?: string[] } = {}) {
  const prisma = prismaStub(options.orgFound ?? true);
  const secrets = secretsStub(options.secrets ?? [SECRET]);
  const audit = auditStub();
  const guard = new SlackSignatureGuard(
    prisma as never,
    secrets.stub,
    audit.stub,
  );
  return { guard, prisma, secrets, audit };
}

describe('a genuine, correctly-signed delivery', () => {
  it('passes, and hands the PARSED payload and resolved org downstream', async () => {
    const { guard } = guardWith();
    const req = request();
    await expect(guard.canActivate(contextFor(req))).resolves.toBe(true);
    // The controller must never re-parse the body, and must never be able to
    // read a tenant out of it.
    expect(req.slackOrg).toEqual({ id: ORG_ID, slug: SLUG });
    expect(req.slackPayload).toMatchObject({
      type: 'block_actions',
      channelId: 'C0INC',
      userId: 'U0DANA',
      action: { position: 'support', proposalId: 'p-1' },
    });
  });

  it('verifies the EXACT BYTES, so a body re-serialized in transit is refused', async () => {
    // The failure mode this catches is the one T199 flags: a parser that hands
    // back a re-rendered form body fails every signature, and the refusal looks
    // from the customer's side like a wrong signing secret. Here the raw bytes
    // are signed and then reordered — same fields, same values, different bytes.
    const body = bodyOf();
    const { guard } = guardWith();
    const req = request({ body });
    req.rawBody = Buffer.from(`${body}&extra=1`, 'utf8');
    await expect(guard.canActivate(contextFor(req))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('the refusal is UNIFORM and reason-free (invariant 1)', () => {
  it('returns a byte-identical 401 for every authentication cause', async () => {
    const causes: Array<[string, () => Promise<unknown>]> = [
      ['missing signature', () => {
        const { guard } = guardWith();
        const req = request();
        delete req.headers[SLACK_SIGNATURE_HEADER];
        return guard.canActivate(contextFor(req));
      }],
      ['malformed signature', () => {
        const { guard } = guardWith();
        return guard.canActivate(contextFor(request({ signature: 'garbage' })));
      }],
      ['wrong secret', () => {
        const { guard } = guardWith();
        return guard.canActivate(contextFor(request({ secret: 'not-the-secret' })));
      }],
      ['unknown org', () => {
        const { guard } = guardWith({ orgFound: false });
        return guard.canActivate(contextFor(request()));
      }],
      ['nothing configured', () => {
        const { guard } = guardWith({ secrets: [] });
        return guard.canActivate(contextFor(request()));
      }],
      ['stale timestamp', () => {
        const { guard } = guardWith();
        const old = String(Math.floor(Date.now() / 1000) - 3600);
        return guard.canActivate(contextFor(request({ timestamp: old })));
      }],
    ];

    const bodies: unknown[] = [];
    for (const [, run] of causes) {
      await run().then(
        () => {
          throw new Error('expected a refusal');
        },
        (error: unknown) => {
          expect(error).toBeInstanceOf(UnauthorizedException);
          bodies.push((error as UnauthorizedException).getResponse());
        },
      );
    }
    // ONE body, six causes. An unknown organization and a wrong secret must be
    // indistinguishable from outside, or the endpoint enumerates customers.
    for (const body of bodies) expect(body).toEqual(bodies[0]);
    expect(bodies[0]).toEqual({ error: 'unauthorized' });
  });

  it('records the distinct reason in the AUDIT LOG, never on the wire', async () => {
    const { guard, audit } = guardWith({ orgFound: false });
    await expect(guard.canActivate(contextFor(request()))).rejects.toBeInstanceOf(UnauthorizedException);
    // ⚠️ AND THE UNRESOLVED SLUG IS NOT RECORDED WITH IT. For an unknown org the
    // slug is arbitrary attacker text; carrying it into the audit metadata would
    // let anyone write chosen strings into the audit store, one refusal at a
    // time. `PagerDutySignatureGuard` makes the same distinction, and it is why
    // only the case below — where the slug resolved to a REAL organization —
    // carries it.
    expect(audit.record).toHaveBeenCalledWith(SLACK_AUDIT_SOURCE, 'unknown_org', '203.0.113.7', {});
  });

  it('records the RESOLVED slug only once it is known to be a real organization', async () => {
    const { guard, audit } = guardWith();
    await expect(
      guard.canActivate(contextFor(request({ secret: 'not-the-secret' }))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(audit.record).toHaveBeenCalledWith(SLACK_AUDIT_SOURCE, 'signature_invalid', '203.0.113.7', { slug: SLUG });
  });

  it('a 401 survives an audit-store outage rather than becoming a 500', async () => {
    // A 500 would both leak that something internal broke and, on some
    // providers, invite a retry of a delivery that must not be retried.
    const { guard, audit } = guardWith({ secrets: [] });
    audit.record.mockRejectedValueOnce(new Error('audit store down'));
    await expect(guard.canActivate(contextFor(request()))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('cheap checks run before the database (invariant: shed a flood early)', () => {
  it('a malformed signature costs ZERO tenant lookups and ZERO secret reads', async () => {
    const { guard, prisma, secrets } = guardWith();
    await expect(
      guard.canActivate(contextFor(request({ signature: 'v1=nope' }))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.calls).toEqual([]);
    expect(secrets.forTenant).not.toHaveBeenCalled();
  });

  it('a STALE delivery costs zero too — the replay window precedes the lookups', async () => {
    const { guard, prisma, secrets } = guardWith();
    const old = String(Math.floor(Date.now() / 1000) - 3600);
    await expect(
      guard.canActivate(contextFor(request({ timestamp: old }))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.calls).toEqual([]);
    expect(secrets.forTenant).not.toHaveBeenCalled();
  });

  it('CONTROL: a genuine delivery DOES reach both, so the zeroes above mean something', async () => {
    const { guard, prisma, secrets } = guardWith();
    await expect(guard.canActivate(contextFor(request()))).resolves.toBe(true);
    expect(prisma.calls).toHaveLength(1);
    expect(secrets.forTenant).toHaveBeenCalledWith(ORG_ID);
  });

  it('an unparseable body is refused before the tenant lookup, as a 400', async () => {
    // A body that is not a Slack payload at all is a BAD REQUEST, not an
    // authentication failure — and it is still refused before Postgres.
    const { guard, prisma } = guardWith();
    const req = request({ body: 'payload=not-json' });
    await expect(guard.canActivate(contextFor(req))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.calls).toEqual([]);
  });
});

describe('it fails closed (invariant 2)', () => {
  it('an org with NO signing secret refuses every delivery, exactly as a wrong secret does', async () => {
    // This is the DEFAULT state of every existing Slack connection — the
    // signing secret is optional — and it is what keeps this route inert for
    // every tenant that has not deliberately opted into vote-from-chat.
    const { guard } = guardWith({ secrets: [] });
    await expect(guard.canActivate(contextFor(request()))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('a slug that resolves to nothing is refused with no secret read attempted', async () => {
    const { guard, secrets } = guardWith({ orgFound: false });
    await expect(guard.canActivate(contextFor(request()))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(secrets.forTenant).not.toHaveBeenCalled();
  });

  it('an absurdly long slug never reaches the resolver', async () => {
    const { guard, prisma } = guardWith();
    await expect(
      guard.canActivate(contextFor(request({ slug: 'a'.repeat(500) }))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.calls).toEqual([]);
  });
});
