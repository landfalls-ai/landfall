// Feature 048 follow-up — the two lifecycle emails that shipped as templates
// with no sender: incident-resolved and integration-stale.
//
// Both assertions are about the TRIGGER discipline, not the rendering (the
// templates have their own unit suite): exactly one send per trigger, and no
// send on a repeat — a re-appended resolved status is not a new resolution,
// and a still-failing integration re-checked within the 24h cooldown is not
// news.

import request from 'supertest';
import type { Server } from 'node:http';
import { startStack, type IntegrationStack } from './bootstrap';

const PASSWORD = 'correct-horse-battery-staple';
const OWNER = 'lifecycle-owner@example.com';
const SLUG = 'lifecycle-org';

/** Count captured emails whose Subject contains `subjectContains`. */
async function countEmails(apiUrl: string, subjectContains: string): Promise<number> {
  const res = await fetch(`${apiUrl}/api/v2/messages?limit=250`);
  const data = (await res.json()) as {
    items: Array<{ Content: { Headers: Record<string, string[]> } }>;
  };
  return data.items.filter((m) =>
    (m.Content.Headers['Subject']?.[0] ?? '').includes(subjectContains),
  ).length;
}

/** Poll until at least one matching email arrives (the send is awaited inside
 * the triggering request, so this converges fast — the timeout is slack, not
 * an expected wait). */
async function waitForEmail(
  apiUrl: string,
  subjectContains: string,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await countEmails(apiUrl, subjectContains)) > 0) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no email with subject containing "${subjectContains}" arrived`);
}

describe('lifecycle emails (feature 048 follow-up) integration', () => {
  let stack: IntegrationStack;
  let server: Server;
  let token: string;

  beforeAll(async () => {
    stack = await startStack();
    server = stack.app.getHttpServer();

    const reg = await request(server)
      .post('/auth/register')
      .send({ email: OWNER, password: PASSWORD })
      .expect(201);
    token = reg.body.accessToken;

    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: SLUG, slug: SLUG })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  }, 60_000);

  /** Append at the current timeline head, retrying the optimistic-concurrency
   * 409 (the helper the governance specs carry). Feature 20260904-095747
   * (FR-021): `POST /o/:slug/incidents` declares the incident itself with an
   * `incident.opened` at seq 0, so no append below may assume seq 0 is free. */
  async function postEvent(incidentId: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = (
        await request(server)
          .get(`/o/${SLUG}/incidents/${incidentId}/events`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body as Array<{ seq?: number }>;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${SLUG}/incidents/${incidentId}/events`)
        .set('Authorization', `Bearer ${token}`)
        .send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) -> ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  it('emails the participants once when a human resolves an incident — and not again on a repeat', async () => {
    const incident = await request(server)
      .post(`/o/${SLUG}/incidents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    const incidentId: string = incident.body.id;

    // The web's title-setting declaration lands at the head, after the
    // server's own seq-0 declaration (the number in the subject comes from
    // that one either way).
    await postEvent(incidentId, 'incident.opened', { title: 'Checkout 5xx', status: 'open', severity: 'sev1' });

    // The human decision (Principle V): a status.changed into a resolved-like
    // status. This is the one trigger.
    await postEvent(incidentId, 'status.changed', { status: 'resolved' });

    // Subject: "{org name} {number} resolved after {duration}".
    await waitForEmail(stack.mailhogApiUrl, 'resolved after');
    expect(await countEmails(stack.mailhogApiUrl, 'resolved after')).toBe(1);

    // A REPEATED resolved append is not a transition — nothing more is sent.
    // (The send is awaited inside the append request, so by the time this
    // response returns, any wrongly-triggered mail would already be captured.)
    await postEvent(incidentId, 'status.changed', { status: 'resolved' });
    await new Promise((r) => setTimeout(r, 300));
    expect(await countEmails(stack.mailhogApiUrl, 'resolved after')).toBe(1);
  });

  it('emails the admins once when a configured integration goes stale — and not again within the cooldown', async () => {
    // Configure the mock provider (not in the verify-before-save set, so a
    // credential that will later fail its health check still persists).
    await request(server)
      .post(`/o/${SLUG}/integrations/mock/configure`)
      .set('Authorization', `Bearer ${token}`)
      .send({ config: { apiKey: 'k' } })
      .expect(201);

    // A health check with an explicitly EMPTY apiKey fails deterministically
    // ('apiKey required') without any network egress. Explicit, not omitted:
    // since #1207 a bodiless check on a CONFIGURED connection verifies the
    // STORED config (which is valid here) — this test needs the check to fail,
    // so it supplies the failing config itself.
    const failing = await request(server)
      .post(`/o/${SLUG}/integrations/mock/health-check`)
      .set('Authorization', `Bearer ${token}`)
      .send({ config: { apiKey: '' } })
      .expect(200);
    expect(failing.body.status).toBe('failed');

    await waitForEmail(stack.mailhogApiUrl, 'Landfall lost access to Mock Provider');
    expect(
      await countEmails(stack.mailhogApiUrl, 'Landfall lost access to Mock Provider'),
    ).toBe(1);

    // Still failing, re-checked immediately: inside the 24h cooldown, so no
    // second email — a flapping integration must not spam the admins.
    await request(server)
      .post(`/o/${SLUG}/integrations/mock/health-check`)
      .set('Authorization', `Bearer ${token}`)
      .send({ config: { apiKey: '' } })
      .expect(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(
      await countEmails(stack.mailhogApiUrl, 'Landfall lost access to Mock Provider'),
    ).toBe(1);
  });
});
