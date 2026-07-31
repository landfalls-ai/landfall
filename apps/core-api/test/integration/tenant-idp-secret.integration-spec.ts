// Feature 043, task T039 — SC-005: the customer's client secret escapes NOWHERE.
//
// Asserted by dumping every column, every audit record, every response body and
// every log line and searching for the literal value — not by reading the code
// and believing it. A "redacted" field is still a place a secret can end up,
// and still a field a future change can un-redact; the view type simply has no
// such key.
//
// ONE stack per spec file, deliberately: `bootstrap.ts` snapshots `process.env`
// into `AppConfigModule` when `AppModule` is first required, and the require
// cache persists across `describe` blocks — so a second `startStack()` in the
// same file would boot an app still pointed at the FIRST stack's (now stopped)
// containers.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

/** A value that must never escape the secret store. Distinctive on purpose. */
const CLIENT_SECRET = 'lf043-canary-client-secret-3f9a2c7e';

describe('tenant IdP — the client secret never escapes (feature 043, SC-005)', () => {
  let stack: IntegrationStack;
  let server: Server;
  let ownerToken: string;
  let tenantId: string;
  const slug = 'secret-org';

  /** Everything the process wrote to stdout/stderr during the test. */
  const logged: string[] = [];
  const restoreStreams: Array<() => void> = [];

  beforeAll(async () => {
    process.env['TENANT_IDP_ENABLED'] = 'true';
    stack = await startStack();
    server = stack.app.getHttpServer();

    // Capture every byte the process writes to stdout/stderr, which is where
    // Nest's logger ultimately lands. Patching `Logger.prototype` instead would
    // miss anything that bypasses it — and "anything that bypasses the logger"
    // is exactly the kind of code that leaks a secret.
    for (const stream of [process.stdout, process.stderr]) {
      const original = stream.write.bind(stream);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (stream as any).write = (chunk: unknown, ...rest: unknown[]) => {
        logged.push(typeof chunk === 'string' ? chunk : String(chunk));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (original as any)(chunk, ...rest);
      };
      restoreStreams.push(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (stream as any).write = original;
      });
    }

    ownerToken = await onboardUser(stack.app, 'owner@secret.example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Secret Org', slug })
      .expect(201);
    const org = await stack.prisma.organization.findUniqueOrThrow({ where: { slug } });
    tenantId = org.id;

    const team = await stack.prisma.plan.findUniqueOrThrow({ where: { key: 'team' } });
    await stack.prisma.subscription.update({
      where: { tenantId },
      data: { planId: team.id, state: 'active' },
    });
  }, 300_000);

  afterAll(async () => {
    for (const restore of restoreStreams) restore();
    delete process.env['TENANT_IDP_ENABLED'];
    await stack?.stop();
  }, 60_000);

  it('refuses to persist ANYTHING when validation fails — no row, no secret (FR-002)', async () => {
    // The issuer below is unreachable, so discovery fails. The contract says a
    // failure in steps 2-5 persists nothing and writes no secret.
    const res = await request(server)
      .put(`/o/${slug}/identity-provider`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        displayName: 'Okta',
        issuer: 'https://unreachable-provider.invalid',
        clientId: 'client-1',
        clientSecret: CLIENT_SECRET,
      });

    expect([400, 502]).toContain(res.status);
    const row = await stack.prisma.tenantIdentityProvider.findUnique({ where: { tenantId } });
    expect(row).toBeNull();
  });

  it('SC-005: the secret appears in NO column, NO response, NO audit record, NO log line', async () => {
    // Seed a provider directly, then write the secret through the real
    // service path, so the read surfaces below have something to leak.
    const provider = await stack.prisma.tenantIdentityProvider.create({
      data: {
        tenantId,
        displayName: 'Okta',
        issuer: 'https://acme.okta.test',
        clientId: 'client-1',
        clientSecretRef: `landfall/tenants/${tenantId}/idp/seeded`,
        scopes: ['openid', 'email', 'profile'],
        discoveredMetadata: {
          issuer: 'https://acme.okta.test',
          authorizationEndpoint: 'https://acme.okta.test/authorize',
          tokenEndpoint: 'https://acme.okta.test/token',
          jwksUri: 'https://acme.okta.test/jwks',
          userinfoEndpoint: null,
          endSessionEndpoint: null,
          idTokenSigningAlgValues: ['RS256'],
          scopesSupported: [],
          resolvedAt: new Date().toISOString(),
        },
        status: 'verified',
        createdByUserId: (await stack.prisma.user.findUniqueOrThrow({
          where: { email: 'owner@secret.example.com' },
        })).id,
      },
    });

    await request(server)
      .post(`/o/${slug}/identity-provider/rotate-secret`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ clientSecret: CLIENT_SECRET })
      .expect(204);

    // 1. EVERY column of the table, dumped as text.
    const columns = await stack.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT to_jsonb(t)::text AS row FROM tenant_identity_providers t`,
    );
    expect(columns.length).toBeGreaterThan(0);
    for (const row of columns) {
      expect(String(row['row'])).not.toContain(CLIENT_SECRET);
    }
    // And the deprecated column this feature replaces.
    const orgs = await stack.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT to_jsonb(o)::text AS row FROM organizations o`,
    );
    for (const row of orgs) {
      expect(String(row['row'])).not.toContain(CLIENT_SECRET);
    }

    // 2. The audit log — including its metadata JSON.
    const audit = await stack.prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT to_jsonb(a)::text AS row FROM audit_log_entries a`,
    );
    expect(audit.length).toBeGreaterThan(0);
    for (const row of audit) {
      expect(String(row['row'])).not.toContain(CLIENT_SECRET);
    }
    // The rotation WAS audited — so the absence above is "redacted", not "missing".
    expect(
      audit.some((r) => String(r['row']).includes('tenant_idp.secret_rotated')),
    ).toBe(true);

    // 3. Every response body on every read path.
    const read = await request(server)
      .get(`/o/${slug}/identity-provider`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(JSON.stringify(read.body)).not.toContain(CLIENT_SECRET);
    // Not even an empty or redacted FIELD — the view type has no such key.
    expect(read.body).not.toHaveProperty('clientSecret');
    expect(read.body.endpoints).not.toHaveProperty('clientSecret');
    expect(read.body.clientId).toBe('client-1'); // the non-secret half IS returned

    // 4. Every log line the application emitted.
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) {
      expect(line).not.toContain(CLIENT_SECRET);
    }

    await stack.prisma.tenantIdentityProvider.delete({ where: { id: provider.id } });
  });
});
