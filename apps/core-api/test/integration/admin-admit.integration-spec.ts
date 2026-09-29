// admin-admit.integration-spec.ts — US2 of Main-Context Integrity
// (specs/20260904-095747-main-context-integrity, D2, FR-007–FR-011; task
// T023; `contracts/admin-admit.md`): an admin admits a waiting item with a
// reason, end to end over real HTTP against a real Postgres, read back through
// `GET …/governance` and the postmortem draft. Testcontainers: real Postgres +
// NATS + OpenFGA + MailHog.
//
// Two humans: the org OWNER (FGA `admin`, so "owner or admin" is one relation)
// and a RESPONDER member who came in through a mailed invitation
// (`governance-settings.integration-spec.ts`'s setup). The gate is enforcing.
//
// What it proves, in order:
//   • the member is refused on `/admit` (403, the guard), an admit without a
//     reason is a 400 (the body schema), and the owner's admit with a reason
//     appends `claim.admitted { trigger: 'human-override', reason }`;
//   • the governance view shows `entry.reason === 'human-override'` with
//     `overriddenBy` and `overrideReason`, and the postmortem's main-context
//     section prints "admitted by <admin>: <reason>" (FR-008);
//   • turning the setting off writes the audit row `{ setting: 'adminAdmit',
//     before: true, after: false }` (FR-010) and both `/admit` and
//     `/override { admit }` answer 409 naming the setting (FR-009); nothing
//     already admitted changes;
//   • an admit landing after a corroboration already met the bar produces
//     exactly one entry, with the first write's reason (spec edge case).
import request from 'supertest';
import type { TimelineEvent } from '@landfall/contracts';
import type { GovernanceProjection } from '@landfall/vetting';
import { renderPostmortemMarkdown } from '@landfall/scribe';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { readTokenFromEmail } from './mailhog';

type ContextItem = GovernanceProjection['items'][number];

interface AuditEntry {
  actorId: string;
  action: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}

const OFF_MESSAGE = 'Direct admission by admins is off for this organization (Settings → Governance)';

describe('admin admit — POST …/claims/:seq/admit and its setting (T023, US2)', () => {
  jest.setTimeout(300_000);

  const slug = 'admin-admit-org';
  const CAUSAL = 'the 14:02 rollback caused the 5xx spike';
  const CAUSAL_2 = 'the CDN config push at 14:05 made it worse';
  const OBSERVATION = 'origin pool unhealthy on 3 hosts';
  const REASON = 'confirmed on the LB health panel';

  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let ownerToken: string;
  let ownerSub: string;
  let memberToken: string;
  let incidentId: string;

  const bearer = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });
  const asOwner = () => bearer(ownerToken);
  const asMember = () => bearer(memberToken);
  const base = () => `/o/${slug}/incidents/${incidentId}`;
  const settingsPath = `/o/${slug}/governance-settings`;

  async function timeline(): Promise<TimelineEvent[]> {
    return (await request(server).get(`${base()}/events`).set(asOwner()).expect(200)).body as TimelineEvent[];
  }

  async function postEvent(type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const tl = await timeline();
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server).post(`${base()}/events`).set(asOwner()).send({ type, expectedSeq, payload });
      if (res.status === 201) return expectedSeq;
      if (res.status !== 409) throw new Error(`postEvent(${type}) → ${res.status}: ${JSON.stringify(res.body)}`);
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  async function stage(asToken: string, claimClass: string, statement: string): Promise<number> {
    const r = await request(server).post(`${base()}/claims`).set(bearer(asToken)).send({ claimClass, statement });
    if (r.status !== 202) throw new Error(`stage → ${r.status}: ${JSON.stringify(r.body)}`);
    return r.body.claimSeq as number;
  }

  async function governance(): Promise<GovernanceProjection> {
    return (await request(server).get(`${base()}/governance`).set(asOwner()).expect(200)).body as GovernanceProjection;
  }

  const findingItem = (view: GovernanceProjection, seq: number): ContextItem | undefined => view.items.find((i) => i.kind === 'finding' && i.anchorSeq === seq);

  const admittedEventsFor = (tl: TimelineEvent[], seq: number): TimelineEvent[] =>
    tl.filter((e) => e.type === 'claim.admitted' && Number((e.payload as Record<string, unknown>)['claimSeq']) === seq);

  async function auditRows(): Promise<AuditEntry[]> {
    return (await request(server).get(`/o/${slug}/audit`).set(asOwner()).expect(200)).body as AuditEntry[];
  }

  beforeAll(async () => {
    process.env.ADMISSION_GATE_ENABLED = 'true';
    process.env.CHAT_REACTION_ENABLED = 'false'; // keep the timeline deterministic
    stack = await startStack();
    server = stack.app.getHttpServer();

    ownerToken = await onboardUser(stack.app, 'admin-admit-owner@example.com');
    const org = await request(server).post('/onboarding/organizations').set(asOwner()).send({ name: 'Admin Admit Org', slug }).expect(201);
    ownerSub = org.body.ownerUserId as string;
    await request(server).patch(`/o/${slug}/admission-policy`).set(asOwner()).send({ enabled: true }).expect(200);

    // A responder member — a real invitation, accepted through the mailed token.
    await request(server).post(`/o/${slug}/invitations`).set(asOwner()).send({ email: 'admin-admit-member@example.com', role: 'responder' }).expect(201);
    const inviteToken = await readTokenFromEmail(stack.mailhogApiUrl, 'admin-admit-member@example.com');
    const accept = await request(server).post('/invitations/accept').send({ token: inviteToken }).expect(200);
    memberToken = accept.body.accessToken as string;

    // DECLARED, the web's own flow.
    const created = await request(server).post(`/o/${slug}/incidents`).set(asOwner()).expect(201);
    incidentId = created.body.id as string;
    await postEvent('incident.opened', { title: 'CloudFront 5xx spike', severity: 'sev2' });
  }, 300_000);

  afterAll(async () => {
    await stack?.app?.close();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  });

  it('the setting defaults to ON and is served beside the retraction mode', async () => {
    const res = await request(server).get(settingsPath).set(asOwner()).expect(200);
    expect(res.body.adminAdmitEnabled).toBe(true);
    expect(res.body.retractionDeliveryMode).toBe('urgency-routing');
  });

  describe('an admin admits a waiting causal claim with a reason', () => {
    let seq: number;

    beforeAll(async () => {
      // The MEMBER stages it (so the owner is not its author), a causal claim:
      // two corroborations, one an org member, a human in the chain. Nobody
      // corroborates — it waits.
      seq = await stage(memberToken, 'causal', CAUSAL);
      const before = await governance();
      expect(findingItem(before, seq)!.state).toBe('waiting');
    });

    it('refuses the member on /admit with 403 (the guard asks for the org admin relation)', async () => {
      await request(server).post(`${base()}/claims/${seq}/admit`).set(asMember()).send({ reason: 'I insist' }).expect(403);
      expect(admittedEventsFor(await timeline(), seq)).toHaveLength(0);
    });

    it('refuses an admit without a reason with 400 (the body schema), and a stray field the same way', async () => {
      await request(server).post(`${base()}/claims/${seq}/admit`).set(asOwner()).send({}).expect(400);
      await request(server).post(`${base()}/claims/${seq}/admit`).set(asOwner()).send({ reason: '' }).expect(400);
      await request(server).post(`${base()}/claims/${seq}/admit`).set(asOwner()).send({ reason: '   ' }).expect(400);
      await request(server).post(`${base()}/claims/${seq}/admit`).set(asOwner()).send({ reason: 'ok', decision: 'demote' }).expect(400);
      expect(admittedEventsFor(await timeline(), seq)).toHaveLength(0);
    });

    it('answers 202 for the owner and appends claim.admitted { trigger: human-override, reason } authored by the admin', async () => {
      const res = await request(server).post(`${base()}/claims/${seq}/admit`).set(asOwner()).send({ reason: REASON }).expect(202);
      expect(res.body).toEqual({ ok: true, state: 'admitted' });

      const admitted = admittedEventsFor(await timeline(), seq);
      expect(admitted).toHaveLength(1);
      const payload = admitted[0]!.payload as Record<string, unknown>;
      expect(payload).toMatchObject({ claimSeq: seq, trigger: 'human-override', reason: REASON });
      // The actor is the SERVER-resolved participant: the owner, by id and by name.
      expect(payload['humanActorId']).toBe(ownerSub);
      expect(typeof payload['displayName']).toBe('string');
      expect(payload['displayName']).not.toBe(ownerSub);
    });

    it('the governance view shows the entry as a human override with the admin and the reason (FR-008)', async () => {
      const view = await governance();
      const item = findingItem(view, seq)!;
      expect(item.state).toBe('in-context');
      expect(item.entry).toBeDefined();
      expect(item.entry!.reason).toBe('human-override');
      expect(item.entry!.overrideReason).toBe(REASON);
      expect(item.entry!.overriddenBy).toBeDefined();
      expect(item.entry!.overriddenBy!.humanActorId).toBe(ownerSub);
      expect(item.entry!.overriddenBy!.displayName.length).toBeGreaterThan(0);
      expect(item.entry!.overriddenBy!.displayName).not.toBe(ownerSub);
      expect(view.status.inContext).toBe(1);
    });

    it('the postmortem main-context section prints "admitted by <admin>: <reason>"', async () => {
      const draft = (await request(server).get(`${base()}/postmortem`).set(asOwner()).expect(200)).body as {
        mainContext?: { entries: Array<{ statement: string; entry?: { reason: string; overriddenBy?: string; overrideReason?: string } }> };
      };
      expect(draft.mainContext).toBeDefined();
      const entry = draft.mainContext!.entries.find((e) => e.statement === CAUSAL);
      expect(entry).toBeDefined();
      expect(entry!.entry).toMatchObject({ reason: 'human-override', overrideReason: REASON });
      expect(typeof entry!.entry!.overriddenBy).toBe('string');
      expect(entry!.entry!.overriddenBy).not.toBe(ownerSub);

      const { content } = renderPostmortemMarkdown(draft as never);
      const section = content.slice(content.indexOf('## Shared context'));
      expect(section).toContain(`admitted by ${entry!.entry!.overriddenBy}: ${REASON}`);
      expect(content).not.toContain(ownerSub);
    });
  });

  describe('the setting turned off', () => {
    let seq: number;

    beforeAll(async () => {
      seq = await stage(memberToken, 'causal', CAUSAL_2);
    });

    it('PATCH { adminAdmitEnabled: false } persists and writes governance.settings.changed { setting: adminAdmit, before: true, after: false } (FR-010)', async () => {
      const patched = await request(server).patch(settingsPath).set(asOwner()).send({ adminAdmitEnabled: false }).expect(200);
      expect(patched.body.adminAdmitEnabled).toBe(false);
      const read = await request(server).get(settingsPath).set(asOwner()).expect(200);
      expect(read.body.adminAdmitEnabled).toBe(false);

      const rows = (await auditRows()).filter((e) => e.action === 'governance.settings.changed');
      expect(rows).toHaveLength(1);
      expect(rows[0]!.actorId).toBe(ownerSub);
      expect(rows[0]!.targetId).toBe(slug);
      expect(rows[0]!.metadata).toMatchObject({ setting: 'adminAdmit', before: true, after: false });
    });

    it('a PATCH carrying the same value writes no second audit row', async () => {
      await request(server).patch(settingsPath).set(asOwner()).send({ adminAdmitEnabled: false }).expect(200);
      expect((await auditRows()).filter((e) => e.action === 'governance.settings.changed')).toHaveLength(1);
    });

    it('/admit answers 409 naming the setting, and so does the legacy /override { admit } (FR-009)', async () => {
      const direct = await request(server).post(`${base()}/claims/${seq}/admit`).set(asOwner()).send({ reason: 'still sure' }).expect(409);
      expect(direct.body.message).toBe(OFF_MESSAGE);
      const legacy = await request(server).post(`${base()}/claims/${seq}/override`).set(asOwner()).send({ decision: 'admit', reason: 'still sure' }).expect(409);
      expect(legacy.body.message).toBe(OFF_MESSAGE);
      expect(admittedEventsFor(await timeline(), seq)).toHaveLength(0);
      // The member is still a 403 on the admin route, whatever the setting says.
      await request(server).post(`${base()}/claims/${seq}/admit`).set(asMember()).send({ reason: 'I insist' }).expect(403);
    });

    it('nothing already admitted changes: the first claim stays in context with its trail', async () => {
      const view = await governance();
      const first = view.items.find((i) => i.kind === 'finding' && i.statement === CAUSAL)!;
      expect(first.state).toBe('in-context');
      expect(first.entry!.overrideReason).toBe(REASON);
      expect(findingItem(view, seq)!.state).toBe('waiting');
    });

    it('demote through /override is untouched by the setting', async () => {
      await request(server).post(`${base()}/claims/${seq}/override`).set(asOwner()).send({ decision: 'demote', reason: 'not yet' }).expect(202);
    });

    it('turning it back on is audited false → true and /admit works again', async () => {
      await request(server).patch(settingsPath).set(asOwner()).send({ adminAdmitEnabled: true }).expect(200);
      const rows = (await auditRows()).filter((e) => e.action === 'governance.settings.changed');
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.metadata)).toEqual(
        expect.arrayContaining([expect.objectContaining({ setting: 'adminAdmit', before: false, after: true })]),
      );
      await request(server).post(`${base()}/claims/${seq}/admit`).set(asOwner()).send({ reason: 'sure now' }).expect(202);
      expect(findingItem(await governance(), seq)!.entry).toMatchObject({ reason: 'human-override', overrideReason: 'sure now' });
    });
  });

  describe('an admit that lands after a corroboration already met the bar (spec edge case)', () => {
    it('produces exactly one entry, with the first write’s reason', async () => {
      // An OBSERVATION: one corroboration, one an org member. The owner stages,
      // the member corroborates — the bar is met and `claim.admitted
      // { trigger: 'bar-met' }` is materialised.
      const seq = await stage(ownerToken, 'observation', OBSERVATION);
      await request(server).post(`${base()}/claims/${seq}/position`).set(asMember()).send({ position: 'corroborate', reason: 'seen on two hosts' }).expect(202);
      expect(findingItem(await governance(), seq)!.entry!.reason).toBe('bar-met');

      // The admin's admit lands second: accepted (202), but a no-op.
      await request(server).post(`${base()}/claims/${seq}/admit`).set(asOwner()).send({ reason: 'late admit' }).expect(202);

      const admitted = admittedEventsFor(await timeline(), seq);
      expect(admitted).toHaveLength(1);
      expect((admitted[0]!.payload as Record<string, unknown>)['trigger']).toBe('bar-met');
      const item = findingItem(await governance(), seq)!;
      expect(item.state).toBe('in-context');
      expect(item.entry!.reason).toBe('bar-met');
      expect(item.entry!.overrideReason).toBeUndefined();
      // Two admitted items from the earlier blocks plus this one, entered once.
      expect((await governance()).transitions.filter((t) => t.kind === 'entered' && t.item?.kind === 'finding' && t.item.seq === seq)).toHaveLength(1);
    });
  });
});
