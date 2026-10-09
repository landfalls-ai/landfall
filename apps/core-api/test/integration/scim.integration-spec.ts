// T061/T062 — SCIM (US6) integration: an org admin enables SCIM and captures
// the per-org bearer token; a customer IdP provisions a user (creating an active
// `scim` membership + OpenFGA `member` tuple); that user signs in via magic-link
// and can read a membership-gated endpoint; a SCIM `active:false` deprovision
// then denies the SAME endpoint *promptly* (the JWT is still unexpired) and
// removes the FGA tuple; and a token issued for one org cannot act on another.
//
// 594-scim-onboarding (M3/M4): both orgs are moved onto the `team` plan before
// enabling SCIM — `POST /o/:slug/scim/enable` now enforces the `scim`
// entitlement (FR-007), which the default `starter` plan does not carry
// (`plans-seed.service.ts`). Every organization on the live `dev` environment
// is on `starter` today, so this is not a hypothetical: without this fixture
// change, this spec's own `enable()` calls would 402 the moment FR-007 ships.

import request from 'supertest';
import type { Server } from 'node:http';
import { AUTHORIZER, orgObject, userSubject, type Authorizer } from '@landfall/auth';
import { withTenant } from '@landfall/persistence';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';

describe('SCIM provisioning (US6) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let openfga: Authorizer;

  const slugA = 'scim-org-a';
  const slugB = 'scim-org-b';
  const memberEmail = 'scim-member@example.com';

  let orgAId: string;
  let scimTokenA: string;
  let scimTokenB: string;
  let provisionedUserId: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    openfga = stack.app.get<Authorizer>(AUTHORIZER);

    // Org A: owner onboards + creates the org (owner gets the FGA admin tuple).
    const ownerA = await onboardUser(stack.app, 'owner-a@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerA}`)
      .send({ name: 'SCIM Org A', slug: slugA })
      .expect(201);

    const orgA = await stack.prisma.organization.findUnique({
      where: { slug: slugA },
      select: { id: true },
    });
    orgAId = orgA!.id;
    await setPlan(slugA, 'team');

    // Enable SCIM on org A — capture the raw token (returned once).
    const enableA = await request(server)
      .post(`/o/${slugA}/scim/enable`)
      .set('Authorization', `Bearer ${ownerA}`)
      .expect(201);
    scimTokenA = enableA.body.token as string;
    expect(scimTokenA).toBeDefined();

    // Org B: a second, independent tenant with its own SCIM token (for the
    // cross-tenant isolation assertion).
    const ownerB = await onboardUser(stack.app, 'owner-b@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${ownerB}`)
      .send({ name: 'SCIM Org B', slug: slugB })
      .expect(201);
    await setPlan(slugB, 'team');
    const enableB = await request(server)
      .post(`/o/${slugB}/scim/enable`)
      .set('Authorization', `Bearer ${ownerB}`)
      .expect(201);
    scimTokenB = enableB.body.token as string;
  }, 180_000);

  /** Put the organization named `slug` on a plan carrying (or lacking) `scim`. */
  async function setPlan(slug: string, key: 'starter' | 'team'): Promise<void> {
    const [org, plan] = await Promise.all([
      stack.prisma.organization.findUnique({ where: { slug }, select: { id: true } }),
      stack.prisma.plan.findUnique({ where: { key } }),
    ]);
    await stack.prisma.subscription.update({
      where: { tenantId: org!.id },
      data: { planId: plan!.id, state: 'active' },
    });
  }

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  it('rejects SCIM requests without a valid per-org token (401)', async () => {
    await request(server)
      .get(`/scim/v2/${slugA}/Users`)
      .expect(401);

    await request(server)
      .get(`/scim/v2/${slugA}/Users`)
      .set('Authorization', 'Bearer not-the-real-token')
      .expect(401);
  });

  it('provisions a user → active scim membership + FGA member tuple', async () => {
    const res = await request(server)
      .post(`/scim/v2/${slugA}/Users`)
      .set('Authorization', `Bearer ${scimTokenA}`)
      .send({
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
        userName: memberEmail,
        emails: [{ value: memberEmail, primary: true }],
        active: true,
      })
      .expect(201);

    expect(res.body.schemas).toContain(
      'urn:ietf:params:scim:schemas:core:2.0:User',
    );
    expect(res.body.userName).toBe(memberEmail);
    expect(res.body.active).toBe(true);
    expect(res.body.id).toBeDefined();
    provisionedUserId = res.body.id as string;

    // The user + an active `scim` membership exist in org A.
    const membership = await withTenant(stack.prisma, orgAId, (tx) =>
      tx.membership.findUnique({
        where: {
          tenantId_userId: { tenantId: orgAId, userId: provisionedUserId },
        },
      }),
    );
    expect(membership?.status).toBe('active');
    expect(membership?.source).toBe('scim');

    // The OpenFGA `member` tuple was written.
    const isMember = await openfga.check(
      userSubject(provisionedUserId),
      'member',
      orgObject(orgAId),
    );
    expect(isMember).toBe(true);
  });

  it('is idempotent — re-provisioning the same email does not duplicate', async () => {
    const res = await request(server)
      .post(`/scim/v2/${slugA}/Users`)
      .set('Authorization', `Bearer ${scimTokenA}`)
      .send({ userName: memberEmail, active: true })
      .expect(201);
    expect(res.body.id).toBe(provisionedUserId);

    const count = await withTenant(stack.prisma, orgAId, (tx) =>
      tx.membership.count({ where: { tenantId: orgAId } }),
    );
    // owner + the single (linked) scim member = 2.
    expect(count).toBe(2);
  });

  it('is queryable via GET /Users/:id and the userName eq filter', async () => {
    await request(server)
      .get(`/scim/v2/${slugA}/Users/${provisionedUserId}`)
      .set('Authorization', `Bearer ${scimTokenA}`)
      .expect(200);

    const list = await request(server)
      .get(`/scim/v2/${slugA}/Users`)
      .query({ filter: `userName eq "${memberEmail}"` })
      .set('Authorization', `Bearer ${scimTokenA}`)
      .expect(200);
    expect(list.body.totalResults).toBe(1);
    expect(list.body.Resources[0].userName).toBe(memberEmail);
  });

  it('lets the provisioned user sign in and read a member-gated endpoint (200)', async () => {
    const memberToken = await onboardUser(stack.app, memberEmail);

    await request(server)
      .get(`/o/${slugA}/organization`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
  });

  it('deprovisions promptly: same endpoint 403 + FGA tuple removed', async () => {
    // Mint a still-valid session BEFORE deprovision to prove prompt revocation
    // is enforced on live state, not on token expiry.
    const memberToken = await onboardUser(stack.app, memberEmail);

    await request(server)
      .patch(`/scim/v2/${slugA}/Users/${provisionedUserId}`)
      .set('Authorization', `Bearer ${scimTokenA}`)
      .send({
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'replace', path: 'active', value: false }],
      })
      .expect(200);

    // Membership is now deprovisioned.
    const membership = await withTenant(stack.prisma, orgAId, (tx) =>
      tx.membership.findUnique({
        where: {
          tenantId_userId: { tenantId: orgAId, userId: provisionedUserId },
        },
      }),
    );
    expect(membership?.status).toBe('deprovisioned');

    // The still-unexpired session JWT no longer grants access.
    await request(server)
      .get(`/o/${slugA}/organization`)
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(403);

    // The FGA member tuple is gone.
    const isMember = await openfga.check(
      userSubject(provisionedUserId),
      'member',
      orgObject(orgAId),
    );
    expect(isMember).toBe(false);
  });

  it('is tenant-scoped: org A token cannot provision into org B (401)', async () => {
    await request(server)
      .post(`/scim/v2/${slugB}/Users`)
      .set('Authorization', `Bearer ${scimTokenA}`)
      .send({ userName: 'cross-tenant@example.com', active: true })
      .expect(401);

    // Sanity: org B's own token works against org B.
    await request(server)
      .get(`/scim/v2/${slugB}/Users`)
      .set('Authorization', `Bearer ${scimTokenB}`)
      .expect(200);
  });
});
