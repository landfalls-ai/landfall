// incident-pagination.integration-spec.ts — feature 047 (GitHub issue #122),
// US2: keyset-paginated `GET /o/:slug/incidents`. Boots the real stack and
// asserts SC-006 (full walk), SC-007 (hard page bound), SC-008 (cursor half),
// FR-006 (excluded incidents still listed), FR-019 (bad cursor -> 400) and
// FR-022 (concurrent inserts during a walk don't disturb it).
import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { IncidentsService } from '../../src/incidents/incidents.service';

type IncidentItem = { id: string; number: number; title: string | null; synthetic?: boolean };
type IncidentPage = { items: IncidentItem[]; nextCursor: string | null };

describe('incident listing pagination (feature 047 US2) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let sharedToken: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();
    sharedToken = await onboardUser(stack.app, 'proj-047-page-owner@example.com');
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  async function onboardOrg(slug: string): Promise<void> {
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${sharedToken}`)
      .send({ name: slug, slug })
      .expect(201);
  }

  function authHeader() {
    return { Authorization: `Bearer ${sharedToken}` };
  }

  /** Append at the current timeline head, retrying the optimistic-concurrency
   * 409 (the helper the governance specs carry). Feature 20260904-095747
   * (FR-021): `POST /o/:slug/incidents` declares the incident itself with an
   * `incident.opened` at seq 0, so nothing here may assume a seq is free. */
  async function postEvent(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = (await request(server).get(`/o/${slug}/incidents/${incidentId}/events`).set(authHeader()).expect(200))
        .body as Array<{ seq?: number }>;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${slug}/incidents/${incidentId}/events`)
        .set(authHeader())
        .send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) -> ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  async function createIncident(slug: string, title: string): Promise<string> {
    const res = await request(server).post(`/o/${slug}/incidents`).set(authHeader()).expect(201);
    const id = (res.body as { id: string }).id;
    // The web's title-setting declaration, at the head (after the server's).
    await postEvent(slug, id, 'incident.opened', { title, status: 'open' });
    return id;
  }

  function page(slug: string, params: Record<string, string | number> = {}): request.Test {
    const qs = new URLSearchParams(
      Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
    ).toString();
    return request(server)
      .get(`/o/${slug}/incidents${qs ? `?${qs}` : ''}`)
      .set(authHeader());
  }

  it('SC-006: walking every page via cursors yields exactly N incidents, descending, no dup/omit, nextCursor null exactly on the last page', async () => {
    const slug = 'page-walk-org';
    await onboardOrg(slug);

    const N = 25;
    const created: string[] = [];
    for (let i = 0; i < N; i += 1) {
      created.push(await createIncident(slug, `Incident ${i}`));
    }

    const seen: IncidentItem[] = [];
    let cursor: string | undefined;
    let nullCursorCount = 0;
    for (let guard = 0; guard < 100; guard += 1) {
      const res = await page(slug, { limit: 7, ...(cursor ? { cursor } : {}) }).expect(200);
      const body = res.body as IncidentPage;
      seen.push(...body.items);
      if (body.nextCursor === null) {
        nullCursorCount += 1;
        break;
      }
      cursor = body.nextCursor;
    }

    expect(seen).toHaveLength(N);
    expect(nullCursorCount).toBe(1);
    const ids = seen.map((i) => i.id);
    expect(new Set(ids).size).toBe(N); // no duplicates
    expect(new Set(ids)).toEqual(new Set(created)); // no omissions
    const numbers = seen.map((i) => i.number);
    for (let i = 1; i < numbers.length; i += 1) {
      expect(numbers[i]).toBeLessThan(numbers[i - 1]!); // strictly descending
    }
  }, 60_000);

  it('SC-007: no parameter combination returns more than the maximum page size, and rejects out-of-range limits', async () => {
    const slug = 'page-bound-org';
    await onboardOrg(slug);
    for (let i = 0; i < 3; i += 1) await createIncident(slug, `B${i}`);

    await page(slug, { limit: 1000 }).expect(400);
    await page(slug, { limit: 0 }).expect(400);
    await page(slug, { limit: -1 }).expect(400);
    await page(slug, { limit: 'abc' }).expect(400);

    const defaultRes = await page(slug).expect(200);
    expect((defaultRes.body as IncidentPage).items.length).toBeLessThanOrEqual(50);

    const maxRes = await page(slug, { limit: 200 }).expect(200);
    expect((maxRes.body as IncidentPage).items.length).toBeLessThanOrEqual(200);
  }, 60_000);

  it('FR-019: a malformed or undecodable cursor is rejected with 400, never a fallback to page one', async () => {
    const slug = 'page-badcursor-org';
    await onboardOrg(slug);
    await createIncident(slug, 'C0');

    await page(slug, { cursor: 'not-a-real-cursor!!' }).expect(400);
    await page(slug, { cursor: 'x' }).expect(400);
  }, 60_000);

  it('SC-008 (cursor half): a cursor minted in organization A pages organization B normally and reveals nothing of A', async () => {
    const slugA = 'page-tenant-a';
    const slugB = 'page-tenant-b';
    await onboardOrg(slugA);
    await onboardOrg(slugB);

    for (let i = 0; i < 5; i += 1) await createIncident(slugA, `A${i}`);
    const bIds: string[] = [];
    for (let i = 0; i < 3; i += 1) bIds.push(await createIncident(slugB, `B${i}`));

    const firstPageA = (await page(slugA, { limit: 2 }).expect(200)).body as IncidentPage;
    expect(firstPageA.nextCursor).not.toBeNull();
    const foreignCursor = firstPageA.nextCursor!;

    const resB = await page(slugB, { cursor: foreignCursor }).expect(200);
    const bodyB = resB.body as IncidentPage;
    // B's own incidents page normally from that numeric position; nothing of A leaks.
    for (const item of bodyB.items) {
      expect(bIds).toContain(item.id);
    }
  }, 60_000);

  it('FR-006: an incident excluded from metrics (demo/selfmon) is still present in the listing', async () => {
    const slug = 'page-excluded-org';
    await onboardOrg(slug);

    const demoId = await createIncident(slug, 'Demo incident');
    const realId = await createIncident(slug, 'Real incident');
    // `demo.marked` is server-only (specs/20261002-124029-practice-rooms): the public
    // route refuses it, so the marker is appended the way the product appends it.
    const tl = (await request(server).get(`/o/${slug}/incidents/${demoId}/events`).set(authHeader()).expect(200))
      .body as Array<{ seq?: number }>;
    const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
    await request(server)
      .post(`/o/${slug}/incidents/${demoId}/events`)
      .set(authHeader())
      .send({ type: 'demo.marked', expectedSeq, payload: { synthetic: true } })
      .expect(403);
    await stack.app.get(IncidentsService).appendSystemEvent(slug, demoId, { type: 'demo.marked', expectedSeq, payload: { synthetic: true } }, 'integration-test');

    const res = await page(slug).expect(200);
    const items = (res.body as IncidentPage).items;
    expect(items.some((i) => i.id === demoId)).toBe(true);
    // The list item says so, which is what the web shows as a Demo pill.
    expect(items.find((i) => i.id === demoId)?.synthetic).toBe(true);
    expect(items.find((i) => i.id === realId)?.synthetic).toBeFalsy();
  }, 60_000);

  it('FR-022: incidents created during a paging walk do not disturb the remaining pages', async () => {
    const slug = 'page-concurrent-org';
    await onboardOrg(slug);

    const initial: string[] = [];
    for (let i = 0; i < 6; i += 1) initial.push(await createIncident(slug, `I${i}`));

    const firstPage = (await page(slug, { limit: 4 }).expect(200)).body as IncidentPage;
    expect(firstPage.nextCursor).not.toBeNull();

    // New incidents created after the first page was fetched sort AHEAD
    // (higher number) and must not appear on the remaining pages of this walk.
    await createIncident(slug, 'late-arrival-1');
    await createIncident(slug, 'late-arrival-2');

    const secondPage = (await page(slug, { limit: 4, cursor: firstPage.nextCursor! }).expect(200))
      .body as IncidentPage;

    const walkIds = new Set([...firstPage.items.map((i) => i.id), ...secondPage.items.map((i) => i.id)]);
    expect(walkIds.size).toBe(6);
    for (const id of initial) expect(walkIds.has(id)).toBe(true);
    expect(secondPage.nextCursor).toBeNull();
  }, 60_000);
});
