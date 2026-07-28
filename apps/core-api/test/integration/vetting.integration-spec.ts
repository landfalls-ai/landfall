// vetting.integration-spec.ts — feature 029 GATE (Testcontainers: real Postgres +
// NATS). Boots the full app (so the OutboxRelayWorker relays incident events to
// NATS and the ChatReactionService consumes them), then drives the full vetting
// path end to end and asserts the critical guardrails:
//   • flag → agent-alone vote does NOT quarantine (SC-005), then a corroborating
//     HUMAN vote crosses the quorum → quarantined + an event-sourced
//     context.quarantined marker (US1)
//   • the quarantined item leaves the main-feed projection but the RAW timeline
//     still contains it (hide-not-delete, FR-018 / SC-002) — GET /vetting/feed
//   • a SUBSEQUENT chat-reactive agent turn EXCLUDES the quarantined finding from
//     its assembled context (SC-001, the core safety property): the reply's
//     finding count drops by exactly the one quarantined finding
//   • a human RESTORE re-admits it to the feed AND to the next agent turn (SC-007)
//   • the closed incident's postmortem carries the wrong-context summary (US4)
import request from 'supertest';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import type { TimelineEvent } from '@landfall/contracts';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('confidence & context vetting (feature 029)', () => {
  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'vetting-org';

  beforeAll(async () => {
    process.env.CHAT_REACTION_ENABLED = 'true'; // must be set before the app boots
    stack = await startStack();
    server = stack.app.getHttpServer();
    token = await onboardUser(stack.app, stack.mailhogApiUrl, 'vetting-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Vetting Org', slug })
      .expect(201);
  }, 180_000);

  afterAll(async () => {
    await stack?.app?.close();
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

  async function openIncident(): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title: 'CloudFront 5xx', entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }
  async function timeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200)).body as TimelineEvent[];
  }
  async function nextSeq(id: string): Promise<number> {
    const tl = await timeline(id);
    return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
  }
  /**
   * KNOWN FLAKE — fixed here, do not revert to the single-shot form.
   *
   * The append endpoint enforces optimistic concurrency: a stale `expectedSeq`
   * is rejected with 409. Reading `nextSeq` and then posting is therefore a
   * read-then-write race — anything that appends to this incident in between
   * (background projections, an agent reacting to the room) invalidates the seq
   * we just read.
   *
   * That produced an intermittent `expected 201 "Created", got 409 "Conflict"`
   * at this line, which blocked the autonomous merge gate: `merge-ready` reads
   * `gh pr checks`, so a random red integration run stalls an otherwise
   * mergeable PR. It also cuts the other way — a flaky suite that happens to go
   * green can wave through a genuinely broken change.
   *
   * Retrying with a FRESHLY read seq is the standard remedy and makes the helper
   * deterministic. Deliberately not `jest.retryTimes`, which would re-run the
   * whole test and mask real failures alongside this one.
   */
  async function postEvent(id: string, type: string, payload: Record<string, unknown>): Promise<number> {
    const MAX_ATTEMPTS = 8;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const seq = await nextSeq(id);
      const res = await request(server)
        .post(`/o/${slug}/incidents/${id}/events`)
        .set(auth())
        .send({ type, expectedSeq: seq, payload });
      if (res.status === 201) return seq;
      // Only a concurrency conflict is retryable; anything else is a real failure
      // and must surface immediately rather than being retried into a timeout.
      if (res.status !== 409) {
        throw new Error(`postEvent(${type}): expected 201, got ${res.status} — ${JSON.stringify(res.body)}`);
      }
    }
    throw new Error(`postEvent(${type}): still conflicting after ${MAX_ATTEMPTS} attempts`);
  }
  async function getVetting(id: string): Promise<{ items: Array<{ targetSeq: number; state: string }>; quarantinedSeqs: number[]; incidentOpen: boolean }> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/vetting`).set(auth()).expect(200)).body;
  }
  async function getFeed(id: string): Promise<{ feed: TimelineEvent[]; underReview: TimelineEvent[]; quarantinedSeqs: number[] }> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/vetting/feed`).set(auth()).expect(200)).body;
  }
  async function waitFor(id: string, pred: (tl: TimelineEvent[]) => boolean, ms = 15_000): Promise<TimelineEvent[]> {
    const t0 = Date.now();
    let tl = await timeline(id);
    while (Date.now() - t0 < ms && !pred(tl)) {
      await sleep(300);
      tl = await timeline(id);
    }
    return tl;
  }
  const agentMessages = (tl: TimelineEvent[]): TimelineEvent[] => tl.filter((e) => e.type === 'agent.message');
  const findingCountOf = (msg: TimelineEvent): number => {
    const m = /(\d+) finding\(s\) so far/.exec(String((msg.payload as Record<string, unknown>)?.text ?? ''));
    return m ? Number(m[1]) : NaN;
  };
  /** Post a human @agent question and return the newest agent.message reply. */
  async function ask(id: string, text: string): Promise<TimelineEvent> {
    const before = agentMessages(await timeline(id)).length;
    await postEvent(id, 'chat.message', { text });
    const tl = await waitFor(id, (t) => agentMessages(t).length > before);
    const msgs = agentMessages(tl);
    return msgs[msgs.length - 1];
  }

  it('US1/US2/SC-001/SC-002/SC-005/SC-007: full flag → corroborated quarantine → exclusion → restore', async () => {
    const id = await openIncident();

    // The ONE finding in this incident — the "wrong context" we will quarantine.
    // Posted as an AGENT finding (humanActorId '') so the owner's flag is a
    // third-party flag, not a self-retraction (which would quarantine instantly).
    const findingSeq = await postEvent(id, 'agent.finding', { text: 'WRONG: origin is perfectly healthy', resource: 'origin/p99', humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' });

    // Baseline: a chat-reactive turn sees the finding (finding count includes it).
    const reply0 = await ask(id, '@agent what is the leading hypothesis so far?');
    const baseCount = findingCountOf(reply0);
    expect(baseCount).toBeGreaterThanOrEqual(1);

    // FLAG the finding (owner).
    await request(server).post(`/o/${slug}/incidents/${id}/vetting/flag`).set(auth())
      .send({ targetSeq: findingSeq, targetKind: 'finding', reason: 'origin was NOT healthy — stale claim' }).expect(202);

    // An AGENT vote alone must NOT quarantine a human/agent finding (SC-005). We
    // simulate the diagnosis agent's vote via a system-attributed context.voted.
    await postEvent(id, 'context.voted', { targetSeq: findingSeq, stance: 'concur', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent', at: new Date().toISOString() });
    let v = await getVetting(id);
    expect(v.quarantinedSeqs).not.toContain(findingSeq); // agent alone can't quarantine
    expect(v.items.find((i) => i.targetSeq === findingSeq)?.state).toBe('flagged');

    // A corroborating HUMAN vote crosses the quorum (1 human + 1 agent, net>=2).
    await request(server).post(`/o/${slug}/incidents/${id}/vetting/vote`).set(auth())
      .send({ targetSeq: findingSeq, stance: 'concur' }).expect(202);
    v = await getVetting(id);
    expect(v.quarantinedSeqs).toContain(findingSeq);
    expect(v.items.find((i) => i.targetSeq === findingSeq)?.state).toBe('quarantined');

    // Quarantine is itself an event (event-sourced, auditable).
    const tlAfter = await timeline(id);
    expect(tlAfter.some((e) => e.type === 'context.quarantined' && (e.payload as Record<string, unknown>)?.targetSeq === findingSeq)).toBe(true);

    // SC-002 (feed): the item is gone from the main feed, moved to under-review,
    // but the RAW timeline still contains it (hide-not-delete, FR-018).
    const feed = await getFeed(id);
    expect(feed.feed.some((e) => e.seq === findingSeq)).toBe(false);
    expect(feed.underReview.some((e) => e.seq === findingSeq)).toBe(true);
    expect(tlAfter.some((e) => e.seq === findingSeq)).toBe(true); // never deleted

    // SC-001 (agents): the NEXT chat-reactive turn EXCLUDES the quarantined finding
    // from its assembled context → the finding count drops by exactly one.
    const reply1 = await ask(id, '@agent what is the current leading theory?');
    expect(findingCountOf(reply1)).toBe(baseCount - 1);

    // SC-007: a human RESTORE re-admits it to the feed AND the next agent turn.
    await request(server).post(`/o/${slug}/incidents/${id}/vetting/restore`).set(auth())
      .send({ targetSeq: findingSeq, reason: 'it was actually relevant' }).expect(202);
    v = await getVetting(id);
    expect(v.quarantinedSeqs).not.toContain(findingSeq);
    expect(v.items.find((i) => i.targetSeq === findingSeq)?.state).toBe('restored');
    const feed2 = await getFeed(id);
    expect(feed2.feed.some((e) => e.seq === findingSeq)).toBe(true); // re-admitted to feed
    const reply2 = await ask(id, '@agent any theory now?');
    expect(findingCountOf(reply2)).toBe(baseCount); // finding is back in the agent's context

    // US4: closing the incident yields the wrong-context summary in the postmortem.
    await postEvent(id, 'status.changed', { status: 'resolved' });
    const pm = (await request(server).get(`/o/${slug}/incidents/${id}/postmortem`).set(auth()).expect(200)).body as {
      wrongContext?: { entries: Array<{ targetSeq: number; outcome: string; contested: boolean; postedBy: string }> };
    };
    expect(pm.wrongContext).toBeDefined();
    const entry = pm.wrongContext!.entries.find((e) => e.targetSeq === findingSeq)!;
    expect(entry).toBeDefined();
    expect(entry.outcome).toBe('restored');
    expect(entry.contested).toBe(true);
  }, 120_000);

  it('US3: path confidence surfaces the favored direction and never quarantines', async () => {
    const id = await openIncident();
    await request(server).post(`/o/${slug}/incidents/${id}/vetting/path`).set(auth())
      .send({ pathId: 'hyp-rollback', label: 'Origin rollback caused 5xx', confidence: 0.9 }).expect(202);
    await request(server).post(`/o/${slug}/incidents/${id}/vetting/path`).set(auth())
      .send({ pathId: 'hyp-cdn', label: 'CDN misconfig', confidence: 0.2 }).expect(202);
    const paths = (await request(server).get(`/o/${slug}/incidents/${id}/vetting/paths`).set(auth()).expect(200)).body as Array<{ pathId: string; favored: boolean; score: number }>;
    const favored = paths.find((p) => p.favored)!;
    expect(favored.pathId).toBe('hyp-rollback');
    // A down-voted PATH is a steering signal only — it never quarantines anything.
    const v = await getVetting(id);
    expect(v.quarantinedSeqs).toEqual([]);
  }, 60_000);
});
