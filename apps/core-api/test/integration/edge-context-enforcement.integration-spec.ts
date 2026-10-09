// edge-context-enforcement.integration-spec.ts — story #198 GATE (Testcontainers:
// real Postgres + NATS + Redis + OpenFGA).
//
// #246 made `GET /o/:slug/incidents/:id/events` filter for edge-scoped
// principals, and its unit spec proves the endpoint routes each principal to the
// right projection. This spec proves the thing that actually matters to a war
// room: that the reads an edge agent MAKES — `get_updates`, `get_brief`,
// `read_timeline` — cannot see content the room voted wrong. Those reads are the
// reason the defect existed at all, so they are what this asserts against.
//
// NO CLI PROCESS ANY MORE (2026-09-03). This spec used to spawn the real
// `landfall serve` binary over stdio MCP (`mcp-bridge.ts`) so the three tools
// were exercised through the artifact a customer installs. That binary was the
// pre-rewrite NODE CLI (`landfall-cli#v0.1.1`); the CLI has been Go since
// v0.6.0, the Node implementation was deleted upstream, and the pin never learned
// the short `/j/<code>` share link (`893d76c9`), so it refused every join and
// this gate had been silently red. All three tools are thin wrappers over ONE
// route — `GET …/events` with the edge bearer (`get_updates` adds `?sinceSeq=`,
// `get_brief` is a type histogram over the same rows) — so the property is
// asserted on that route directly, through `edge-join.ts`. The MCP tool
// surface itself is the Go CLI repo's own tests' job.
//
// Three properties, one per acceptance criterion on the ticket:
//   1. an item flagged and voted to quarantine is absent from all three reads
//      from the NEXT read onward, while an unflagged sibling stays visible
//   2. with the admission gate on, another participant's staged-unadmitted claim
//      is absent from those same reads, while the AUTHOR's own staged claim
//      survives for the author's own session (marked `staged`, nothing more)
//   3. the web session's `GET /events` is UNCHANGED against a snapshot taken
//      before any of it — same events, same order, byte-identical, no `staged`
//      marker anywhere. The war room renders the quarantine badges; it needs the
//      rows to render them on.
//
// Property 3 is the one that fails if someone "fixes" the filter by moving it
// onto the route instead of the principal, and 1–2 are the ones that fail if
// anyone re-widens the edge read path. That pairing is the whole point.
import request from 'supertest';
import type { TimelineEvent } from '@landfall/contracts';
import { startStack, type IntegrationStack } from './bootstrap';
import { onboardUser } from './flows';
import { edgeTimeline, joinEdgeAgent, typeHistogram, type EdgeSession } from './edge-join';

/** Distinctive, greppable bodies — the assertions are substring searches. */
const WRONG_FINDING = 'ZZWRONG stale log from a different incident';
const KEPT_FINDING = 'ZZKEEP origin 5xx climbing since the rollback';
const OWN_CLAIM = 'ZZMINE the origin rollback at 14:02 caused the 5xx spike';
const OTHER_CLAIM = 'ZZTHEIRS a cache purge caused the 5xx spike';

describe('edge context enforcement (story #198) — quarantined and unadmitted content at the edge', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let server: ReturnType<IntegrationStack['app']['getHttpServer']>;
  let token: string;
  const slug = 'edge-enforce-org';

  beforeAll(async () => {
    // Product-level switch for criterion 2; the tenant flag is turned on through
    // the admin endpoint below, so the effective gate is the conjunction of both.
    process.env.ADMISSION_GATE_ENABLED = 'true';
    // Keep the timeline deterministic: no reactive agent appending events under us.
    process.env.CHAT_REACTION_ENABLED = 'false';

    stack = await startStack();
    server = stack.app.getHttpServer();

    token = await onboardUser(stack.app, 'edge-enforce-owner@example.com');
    await request(server)
      .post('/onboarding/organizations')
      .set(auth())
      .send({ name: 'Edge Enforce Org', slug })
      .expect(201);
    await request(server).patch(`/o/${slug}/admission-policy`).set(auth()).send({ enabled: true }).expect(200);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    delete process.env.ADMISSION_GATE_ENABLED;
    delete process.env.CHAT_REACTION_ENABLED;
  });

  const auth = (): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

  async function openIncident(title: string): Promise<string> {
    const t = await request(server)
      .post(`/o/${slug}/triggers`)
      .set(auth())
      .send({ title, entityHint: 'service:web-edge', severity: 'sev2' })
      .expect(201);
    return t.body.incidentId as string;
  }

  /** The RAW view — a web session, which is what criterion 3 is about. */
  async function webTimeline(id: string): Promise<TimelineEvent[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/events`).set(auth()).expect(200))
      .body as TimelineEvent[];
  }

  /** Append a raw event, retrying on the optimistic-concurrency 409 (see the
   * note in vetting.integration-spec.ts — a read-then-write race, not a flake
   * worth living with). */
  async function postEvent(id: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const tl = await webTimeline(id);
      const seq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      const res = await request(server)
        .post(`/o/${slug}/incidents/${id}/events`)
        .set(auth())
        .send({ type, expectedSeq: seq, payload });
      if (res.status === 201) return seq;
      if (res.status !== 409) {
        throw new Error(`postEvent(${type}): expected 201, got ${res.status} — ${JSON.stringify(res.body)}`);
      }
    }
    throw new Error(`postEvent(${type}): still conflicting after 8 attempts`);
  }

  /** An agent-authored finding, so a member's flag is third-party review rather
   * than a self-retraction (which quarantines instantly and proves nothing). */
  async function postAgentFinding(id: string, text: string): Promise<number> {
    return postEvent(id, 'agent.finding', {
      text,
      resource: 'origin/p99',
      humanActorId: '',
      agentInstanceId: 'diagnosis-agent',
      displayName: 'Diagnosis Agent',
      kind: 'agent',
    });
  }

  /**
   * Drive feature 029's real quorum: a member flags, an agent concurs (which
   * alone must NOT quarantine), then the member concurs and the quorum closes.
   */
  async function quarantine(id: string, targetSeq: number): Promise<void> {
    await request(server)
      .post(`/o/${slug}/incidents/${id}/vetting/flag`)
      .set(auth())
      .send({ targetSeq, targetKind: 'finding', reason: 'belongs to another incident' })
      .expect(202);
    await postEvent(id, 'context.voted', {
      targetSeq,
      stance: 'concur',
      agentInstanceId: 'edge-a1',
      displayName: 'Claude Code',
      kind: 'agent',
      at: new Date().toISOString(),
    });
    expect(await quarantinedSeqs(id)).not.toContain(targetSeq); // an agent alone cannot silence anyone
    await request(server)
      .post(`/o/${slug}/incidents/${id}/vetting/vote`)
      .set(auth())
      .send({ targetSeq, stance: 'concur' })
      .expect(202);
    expect(await quarantinedSeqs(id)).toContain(targetSeq);
  }

  async function quarantinedSeqs(id: string): Promise<number[]> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/vetting`).set(auth()).expect(200)).body
      .quarantinedSeqs as number[];
  }

  async function claimsView(id: string): Promise<{ admittedSeqs: number[] }> {
    return (await request(server).get(`/o/${slug}/incidents/${id}/claims`).set(auth()).expect(200)).body;
  }

  /** Join the incident as an edge agent over a fresh short link (`edge-join.ts`). */
  function joinEdge(id: string, label: string): Promise<EdgeSession> {
    return joinEdgeAgent(server, { slug, incidentId: id, memberToken: token, label });
  }

  // ---- the three edge reads, each over the ONE route the tools wrap ---------

  /** `read_timeline`: the full filtered stream, as rows. */
  const readTimeline = (id: string, s: EdgeSession) => edgeTimeline(server, slug, id, s);
  /** `get_updates`: the delta after a cursor. */
  const getUpdates = (id: string, s: EdgeSession, sinceSeq: number) => edgeTimeline(server, slug, id, s, { sinceSeq });
  /** `get_brief`'s `type×n` histogram — read one count out. */
  async function briefCount(id: string, s: EdgeSession, type: string): Promise<number> {
    return typeHistogram(await readTimeline(id, s))[type] ?? 0;
  }

  /** Substring semantics over the whole row set, so a leak through ANY field
   * (text, statement, a nested provenance quote…) fails, not just the one
   * the fixture happens to put the body in. */
  const asText = (rows: TimelineEvent[]) => JSON.stringify(rows);

  it('criterion 1: a quarantined item is absent from get_updates / get_brief / read_timeline', async () => {
    const id = await openIncident('CloudFront 5xx — quarantine at the edge');
    const wrongSeq = await postAgentFinding(id, WRONG_FINDING);
    await postAgentFinding(id, KEPT_FINDING);

    const edge = await joinEdge(id, 'Claude Code');

    // Baseline: with nothing flagged, the edge sees both findings.
    expect(asText(await readTimeline(id, edge))).toContain(WRONG_FINDING);
    expect(await briefCount(id, edge, 'agent.finding')).toBe(2);

    await quarantine(id, wrongSeq);

    // From the NEXT read onward, all three reads are blind to it — and the
    // unflagged sibling is untouched, so this is exclusion and not an outage.
    const timelineText = asText(await readTimeline(id, edge));
    expect(timelineText).not.toContain(WRONG_FINDING);
    expect(timelineText).toContain(KEPT_FINDING);

    // sinceSeq -1 replays the whole stream through the delta read, so the result
    // is the filter's doing rather than a cursor having moved past it.
    const updates = asText(await getUpdates(id, edge, -1));
    expect(updates).not.toContain(WRONG_FINDING);
    expect(updates).toContain(KEPT_FINDING);

    expect(await briefCount(id, edge, 'agent.finding')).toBe(1);

    // Hide-not-delete (FR-018): the row is still on the timeline the room reads.
    expect((await webTimeline(id)).some((e) => e.seq === wrongSeq)).toBe(true);
  });

  it("criterion 2: a staged-unadmitted claim is absent at the edge, but the author's own survives", async () => {
    const id = await openIncident('CloudFront 5xx — admission at the edge');

    // The claim the edge session's own human authored (same `sub` on both the
    // web session and the edge token — the edge link is minted by this member).
    const mineSeq = (
      await request(server)
        .post(`/o/${slug}/incidents/${id}/claims`)
        .set(auth())
        .send({ claimClass: 'causal', statement: OWN_CLAIM })
        .expect(202)
    ).body.claimSeq as number;

    // Another participant's claim. Staged raw because a member corroborating
    // through HTTP is the thing that would ADMIT it, which is not this case.
    const theirsSeq = await postEvent(id, 'claim.staged', {
      claimClass: 'causal',
      statement: OTHER_CLAIM,
      provenance: [],
      contradicts: [],
      humanActorId: 'u-someone-else',
      displayName: 'Someone Else',
      kind: 'member',
      at: new Date().toISOString(),
    });

    const admitted = (await claimsView(id)).admittedSeqs;
    expect(admitted).not.toContain(mineSeq);
    expect(admitted).not.toContain(theirsSeq);

    const edge = await joinEdge(id, 'Codex');

    const rows = await readTimeline(id, edge);
    const timelineText = asText(rows);
    expect(timelineText).not.toContain(OTHER_CLAIM);
    expect(timelineText).toContain(OWN_CLAIM);

    // FR-017: `staged` is the ONLY field the filter adds — a neutral marker,
    // never an endorsement, so admission changes visibility and not authority.
    const own = rows.find((r) => r.seq === mineSeq) as unknown as Record<string, unknown>;
    expect(own).toBeDefined();
    const snapshotRow = (await webTimeline(id)).find((e) => e.seq === mineSeq)!;
    expect(Object.keys(own).sort()).toEqual([...Object.keys(snapshotRow), 'staged'].sort());
    expect(own['staged']).toBe(true);

    // The delta read is asserted on identity (seq + type), the same rows the
    // full read filtered, through the `sinceSeq` path.
    const updates = await getUpdates(id, edge, -1);
    expect(updates.some((e) => e.seq === theirsSeq)).toBe(false);
    expect(updates.some((e) => e.seq === mineSeq && e.type === 'claim.staged')).toBe(true);

    expect(await briefCount(id, edge, 'claim.staged')).toBe(1);
  });

  it('criterion 3: the web session GET /events is byte-identical to its pre-filter snapshot', async () => {
    const id = await openIncident('CloudFront 5xx — the raw view is unchanged');
    const wrongSeq = await postAgentFinding(id, WRONG_FINDING);
    const theirsSeq = await postEvent(id, 'claim.staged', {
      claimClass: 'causal',
      statement: OTHER_CLAIM,
      provenance: [],
      contradicts: [],
      humanActorId: 'u-someone-else',
      displayName: 'Someone Else',
      kind: 'member',
      at: new Date().toISOString(),
    });

    // The snapshot: everything the web session saw BEFORE any of it was flagged,
    // and before the admission gate had a claim to hold back.
    const snapshot = await webTimeline(id);
    expect(snapshot.some((e) => e.seq === wrongSeq)).toBe(true);
    expect(snapshot.some((e) => e.seq === theirsSeq)).toBe(true);

    await quarantine(id, wrongSeq);
    expect((await claimsView(id)).admittedSeqs).not.toContain(theirsSeq);

    // An edge read in between — the filter has now actually run against this
    // incident, so the web read below is compared AFTER it, not just after the
    // quarantine vote.
    const edge = await joinEdge(id, 'Claude Code');
    expect(asText(await readTimeline(id, edge))).not.toContain(WRONG_FINDING);

    const after = await webTimeline(id);

    // Every snapshot row is still there, in the same order, byte for byte. The
    // timeline only ever grows, so equality on the prefix is the whole claim.
    expect(JSON.stringify(after.slice(0, snapshot.length))).toBe(JSON.stringify(snapshot));
    // And nothing the edge filter does leaks onto this response.
    expect(after.some((e) => (e as unknown as { staged?: true }).staged === true)).toBe(false);
  });
});
