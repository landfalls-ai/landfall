// buzz-post.pipeline.spec.ts — one post through the comms gate with every
// collaborator faked: draft → approve → send under the standing approval, the
// ledger row and the timeline event that record what happened, the simulated
// branch, the failure/backoff branch, and the two refusals (no approval, no
// connection). No relay, no database.
import { TEMPLATE_VERSION } from '@landfall/buzz-bridge';
import { BuzzPostPipeline } from './buzz-post.pipeline';
import type { BuzzDeliveryRow } from './buzz-delivery.repository';

const TENANT = '00000000-0000-4000-8000-000000000001';
const CHANNEL = '11111111-2222-4333-8444-555555555555';
const ROOT = 'e'.repeat(64);

interface Fakes {
  approval: { valid: boolean; approvedByUserId: string | null; reason?: string };
  channel?: { channelId: string; relayUrl: string };
  sendResult: { status: 'sent' | 'failed' | 'rejected'; simulated?: boolean; output?: string; reason?: string };
  root?: string | null;
}

function build(f: Fakes) {
  const comms: string[] = [];
  const appended: Array<{ type: string; payload: Record<string, unknown> }> = [];
  const rows = new Map<string, BuzzDeliveryRow>();
  const marks: string[] = [];
  const incidents = {
    getTimeline: async () => appended.map((e, i) => ({ seq: i, ...e })),
    appendSystemEvent: async (_s: string, _i: string, dto: { type: string; payload: Record<string, unknown> }) => {
      appended.push({ type: dto.type, payload: dto.payload });
    },
  };
  const commsService = {
    draft: async (_s: string, _i: string, _a: string, b: { channel: string; body: string; kind: string }) => {
      comms.push(`draft:${b.kind}:${b.channel}`);
      return { messageId: 'msg-1', version: 'v1', status: 'drafted', body: b.body };
    },
    approve: async (_s: string, _i: string, by: string) => {
      comms.push(`approve:${by}`);
      return { messageId: 'msg-1', status: 'approved' };
    },
    send: async (_s: string, _i: string, by: string) => {
      comms.push(`send:${by}`);
      return { messageId: 'msg-1', ...f.sendResult };
    },
    list: async () => ({ items: [{ messageId: 'msg-1', channel: `buzz:${CHANNEL}`, body: 'again' }] }),
  };
  const connections = {
    channelFor: async () => f.channel ?? { channelId: CHANNEL, relayUrl: 'https://r' },
    approvalFor: async () => ({ ...f.approval, templateVersion: TEMPLATE_VERSION }),
  };
  const deliveries = {
    rootFor: async () => f.root ?? null,
    upsertPending: async (input: { incidentId: string; sourceSeq: number; kind: string; payloadHash: string; rootEventId?: string | null; replyToEventId?: string | null }) => {
      const key = `${input.incidentId}:${input.sourceSeq}:${input.kind}`;
      const existing = rows.get(key);
      if (existing) return existing;
      const row: BuzzDeliveryRow = {
        id: `d-${rows.size + 1}`,
        tenantId: TENANT,
        incidentId: input.incidentId,
        sourceSeq: input.sourceSeq,
        kind: input.kind as BuzzDeliveryRow['kind'],
        commsMessageId: null,
        status: 'pending',
        attempts: 0,
        nextAttemptAt: new Date(),
        rootEventId: input.rootEventId ?? null,
        replyToEventId: input.replyToEventId ?? null,
        externalEventId: null,
        payloadHash: input.payloadHash,
        lastError: null,
        createdAt: new Date(),
        leaseUntil: null,
        leaseToken: 'lease-1',
      };
      rows.set(key, row);
      return row;
    },
    claim: async (_t: string, id: string) => {
      const row = [...rows.values()].find((r) => r.id === id)!;
      if (row.status !== 'pending') return null;
      row.attempts += 1;
      return row;
    },
    markSent: async (_t: string, id: string, patch: Record<string, unknown>) => {
      marks.push(`sent:${id}:${patch.externalEventId}`);
      const row = [...rows.values()].find((r) => r.id === id)!;
      row.status = 'sent';
    },
    markSimulated: async (_t: string, id: string) => {
      marks.push(`simulated:${id}`);
      const row = [...rows.values()].find((r) => r.id === id)!;
      row.status = 'simulated';
    },
    markFailed: async (_t: string, id: string, error: string) => {
      marks.push(`failed:${id}:${error}`);
      return 'pending' as const;
    },
    markAbandoned: async (_t: string, id: string) => {
      marks.push(`abandoned:${id}`);
    },
  };
  const pipeline = new BuzzPostPipeline(incidents as never, commsService as never, connections as never, deliveries as never);
  return { pipeline, comms, appended, marks, rows };
}

const input = { slug: 'acme', tenantId: TENANT, incidentId: 'inc-1', sourceSeq: 4, kind: 'status' as const, body: 'Status: mitigating' };

describe('BuzzPostPipeline', () => {
  it('walks draft → approve → send under the standing approval and records the result', async () => {
    const { pipeline, comms, appended, marks } = build({
      approval: { valid: true, approvedByUserId: 'admin-1' },
      sendResult: { status: 'sent', simulated: false, output: ROOT },
    });
    expect(await pipeline.post(input)).toBe('sent');
    expect(comms).toEqual([`draft:buzz-status:buzz:${CHANNEL}`, 'approve:admin-1', 'send:admin-1']);
    expect(marks).toEqual([`sent:d-1:${ROOT}`]);
    expect(appended).toHaveLength(1);
    expect(appended[0].type).toBe('buzz.post.recorded');
    expect(appended[0].payload).toMatchObject({ kind: 'status', simulated: false, externalEventId: ROOT, channelId: CHANNEL, templateVersion: TEMPLATE_VERSION });
  });

  it('threads every post after the first under the incident root', async () => {
    const { pipeline, comms } = build({ approval: { valid: true, approvedByUserId: 'a' }, sendResult: { status: 'sent', simulated: false, output: 'f'.repeat(64) }, root: ROOT });
    await pipeline.post(input);
    expect(comms[0]).toBe(`draft:buzz-status:buzz:${CHANNEL}!root=${ROOT}`);
  });

  it('a Buzz-triggered root replies in the originating thread', async () => {
    const { pipeline, comms, appended } = build({ approval: { valid: true, approvedByUserId: 'a' }, sendResult: { status: 'sent', simulated: false, output: 'f'.repeat(64) } });
    const reply = 'd'.repeat(64);
    await pipeline.post({ ...input, kind: 'root', root: ROOT, reply, replyResolved: true });
    expect(comms[0]).toBe(`draft:buzz-root:buzz:${CHANNEL}!root=${ROOT}!reply=${reply}`);
    expect(appended[0].payload.replyResolved).toBe(true);
  });

  it('records a simulated delivery when the simulation adapter answered (dry run)', async () => {
    const { pipeline, marks, appended } = build({ approval: { valid: true, approvedByUserId: 'a' }, sendResult: { status: 'sent', simulated: true } });
    expect(await pipeline.post(input)).toBe('simulated');
    expect(marks).toEqual(['simulated:d-1']);
    expect(appended[0].payload).toMatchObject({ simulated: true });
    expect(appended[0].payload).not.toHaveProperty('externalEventId');
  });

  it('keeps a failed delivery pending for the sweep and appends buzz.post.failed', async () => {
    const { pipeline, marks, appended } = build({ approval: { valid: true, approvedByUserId: 'a' }, sendResult: { status: 'failed', reason: 'relay down' } });
    expect(await pipeline.post(input)).toBe('failed');
    expect(marks[0]).toMatch(/^failed:d-1:relay down/);
    expect(appended[0].type).toBe('buzz.post.failed');
    expect(appended[0].payload).toMatchObject({ attempt: 1, abandoned: false, error: 'relay down' });
  });

  it('drafts nothing without a standing approval or a connection', async () => {
    const unapproved = build({ approval: { valid: false, approvedByUserId: null, reason: 'not-approved' }, sendResult: { status: 'sent' } });
    expect(await unapproved.pipeline.post(input)).toBe('unapproved');
    expect(unapproved.comms).toEqual([]);
    const none = build({ approval: { valid: true, approvedByUserId: 'a' }, sendResult: { status: 'sent' } });
    (none.pipeline as unknown as { connections: { channelFor: () => Promise<undefined> } }).connections.channelFor = async () => undefined;
    expect(await none.pipeline.post(input)).toBe('skipped');
  });

  it('is idempotent on (incident, sourceSeq, kind): a redelivered event posts once', async () => {
    const { pipeline, comms } = build({ approval: { valid: true, approvedByUserId: 'a' }, sendResult: { status: 'sent', simulated: true } });
    await pipeline.post(input);
    expect(await pipeline.post(input)).toBe('skipped');
    expect(comms.filter((c) => c.startsWith('draft'))).toHaveLength(1);
  });

  it('retry() re-drafts the original content as a fresh comms message', async () => {
    const { pipeline, comms, rows } = build({ approval: { valid: true, approvedByUserId: 'a' }, sendResult: { status: 'sent', simulated: false, output: ROOT } });
    await pipeline.post(input);
    const row = [...rows.values()][0];
    row.status = 'pending';
    row.commsMessageId = 'msg-1';
    expect(await pipeline.retry('acme', row)).toBe('sent');
    expect(comms.filter((c) => c.startsWith('draft'))).toHaveLength(2);
  });
});
